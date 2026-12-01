import { z } from 'zod';
import { period } from '../../../backend/src/modules/gestion/gestion.schema.ts';
import { failure, fixtureBlocked, json, readInput, testGuard } from './http.mjs';

const uuid = z.uuid();
const invalid = () => failure(400, 'INVALID_INPUT', 'Revisa la unidad, el vínculo y su vigencia.');
const missing = () =>
  failure(404, 'NOT_FOUND', 'La unidad o su referencia no pertenece a este predio.');
const conflict = () =>
  failure(409, 'VERSION_CONFLICT', 'El estado cambió. Recarga antes de guardar.');
const writer = "EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')";
const activePredio = 'EXISTS(SELECT 1 FROM predio p WHERE p.id=? AND p.archivado=0)';
const unitFields = 'id,predio_id,codigo,nombre,tipo,evidencia,activa,version';
const editable = {
  nombre: z.string().trim().min(1).max(120),
  evidencia: z.string().trim().min(5).max(1000),
};
const createInput = z
  .object({
    ...editable,
    codigo: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,60}$/),
    tipo: z.enum(['unidad', 'seccion']),
  })
  .strict();
const updateInput = z
  .object({ ...editable, activa: z.boolean(), version: z.number().int().positive() })
  .strict();
const relationInput = z
  .object({
    personaId: uuid.optional(),
    servicioId: uuid.optional(),
    tipo: z.enum([
      'contribuyente',
      'ocupante',
      'propietario_declarado',
      'responsable',
      'otro',
      'servicio',
    ]),
    estado: z.enum(['prevista', 'pendiente', 'confirmada']).optional(),
    periodo: period,
  })
  .strict()
  .refine((v) =>
    v.tipo === 'servicio'
      ? Boolean(v.servicioId && !v.personaId && v.estado)
      : Boolean(v.personaId && !v.servicioId && !v.estado),
  );
const closeInput = z
  .object({
    hasta: z.iso.date(),
    version: z.number().int().positive(),
    motivo: z.string().trim().min(5).max(1000),
  })
  .strict();
const unit = (row) => ({ ...row, activa: Boolean(row.activa) });

export async function findUnits(database, q, limit = 21) {
  const { results } = await database
    .prepare(
      `
    SELECT u.id,u.codigo,u.nombre,u.tipo,u.predio_id,p.codigo AS predio_codigo,p.direccion
    FROM unidad_web u JOIN predio p ON p.id=u.predio_id
    WHERE u.activa=1 AND p.archivado=0 AND (instr(lower(u.codigo),lower(?))>0
      OR instr(lower(u.nombre),lower(?))>0 OR instr(lower(p.codigo),lower(?))>0)
    ORDER BY u.codigo,u.id LIMIT ?
  `,
    )
    .bind(q, q, q, limit)
    .all();
  return results;
}

async function readUnits(database, predio) {
  const { results } = await database
    .prepare(`SELECT ${unitFields} FROM unidad_web WHERE predio_id=? ORDER BY codigo,id`)
    .bind(predio)
    .all();
  return json({ items: results.map(unit) });
}

async function readRelations(database, unitId, personal) {
  const { results } = await database
    .prepare(
      `
    SELECT r.id,r.tipo,r.desde,r.hasta,r.evidencia,r.estado,r.version,s.nombre AS servicio
      ${personal ? ',p.id AS persona_id,p.nombre AS persona,p.codigo AS persona_codigo' : ''}
    FROM relacion_unidad_web r LEFT JOIN catalogo s ON s.id=r.servicio_id
      ${personal ? 'LEFT JOIN persona_web p ON p.id=r.persona_id' : ''}
    WHERE r.unidad_id=? ${personal ? '' : 'AND r.persona_id IS NULL'} ORDER BY r.desde DESC,r.id
  `,
    )
    .bind(unitId)
    .all();
  return json({ items: results, personasPermitidas: personal });
}

async function saveUnit(request, database, actor, predio, selected) {
  if (request.method === 'POST' && !selected) {
    const parsed = createInput.safeParse(await readInput(request));
    if (!parsed.success) return invalid();
    const d = parsed.data;
    const saved = await database
      .prepare(
        `INSERT INTO unidad_web(id,predio_id,codigo,nombre,tipo,evidencia,responsable_id)
      SELECT ?,?,?,?,?,?,? WHERE ${activePredio} AND ${testGuard} AND ${writer}
      ON CONFLICT DO NOTHING RETURNING ${unitFields}`,
      )
      .bind(
        crypto.randomUUID(),
        predio,
        d.codigo,
        d.nombre,
        d.tipo,
        d.evidencia,
        actor.id,
        predio,
        actor.id,
      )
      .first();
    return saved
      ? json(unit(saved), 201)
      : failure(409, 'UNIT_CONFLICT', 'El código ya existe o el predio está archivado.');
  }
  if (request.method === 'PATCH' && selected) {
    const parsed = updateInput.safeParse(await readInput(request));
    if (!parsed.success) return invalid();
    const d = parsed.data;
    const saved = await database
      .prepare(
        `UPDATE unidad_web SET nombre=?,evidencia=?,activa=?,version=version+1,responsable_id=?
      WHERE id=? AND predio_id=? AND version=? AND ${activePredio} AND ${testGuard} AND ${writer} RETURNING ${unitFields}`,
      )
      .bind(
        d.nombre,
        d.evidencia,
        Number(d.activa),
        actor.id,
        selected.id,
        predio,
        d.version,
        predio,
        actor.id,
      )
      .first();
    return saved ? json(unit(saved)) : conflict();
  }
  return missing();
}

async function saveRelation(request, database, actor, predio, unitId, relationId) {
  if (request.method !== 'POST') return missing();
  if (relationId) {
    const parsed = closeInput.safeParse(await readInput(request));
    if (!uuid.safeParse(relationId).success || !parsed.success) return invalid();
    const d = parsed.data;
    const row = await database
      .prepare(
        `UPDATE relacion_unidad_web SET hasta=?,motivo_cierre=?,version=version+1,responsable_id=?
      WHERE id=? AND unidad_id=? AND hasta IS NULL AND desde<=? AND version=?
        AND ${activePredio} AND ${testGuard} AND ${writer} RETURNING id,hasta,version`,
      )
      .bind(d.hasta, d.motivo, actor.id, relationId, unitId, d.hasta, d.version, predio, actor.id)
      .first();
    return row ? json(row) : conflict();
  }
  const parsed = relationInput.safeParse(await readInput(request));
  if (!parsed.success) return invalid();
  const d = parsed.data;
  try {
    const row = await database
      .prepare(
        `INSERT INTO relacion_unidad_web(id,unidad_id,persona_id,servicio_id,tipo,estado,desde,hasta,evidencia,responsable_id)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${testGuard} AND ${writer} RETURNING id,version`,
      )
      .bind(
        crypto.randomUUID(),
        unitId,
        d.personaId ?? null,
        d.servicioId ?? null,
        d.tipo,
        d.estado ?? null,
        d.periodo.desde,
        d.periodo.hasta,
        d.periodo.evidencia,
        actor.id,
        actor.id,
      )
      .first();
    return row ? json(row, 201) : conflict();
  } catch (error) {
    const message = String(error?.message ?? '');
    if (message.includes('PERIOD_OVERLAP'))
      return failure(409, 'PERIOD_OVERLAP', 'Ya existe una relación con vigencia superpuesta.');
    if (message.includes('UNIDAD_INACTIVE'))
      return failure(409, 'UNIDAD_INACTIVE', 'La unidad o su predio está inactivo.');
    if (message.includes('SERVICE_INACTIVE') || message.includes('FOREIGN KEY constraint failed'))
      return missing();
    return failure(500, 'WRITE_FAILED', 'No se pudo guardar la relación.');
  }
}

export async function serveUnits(request, database, actor, path, test) {
  if (!test) return fixtureBlocked();
  const get = request.method === 'GET';
  if (get && path === '/unidades/buscar') {
    const q = z
      .object({ q: z.string().trim().min(2).max(100) })
      .strict()
      .safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!q.success) return invalid();
    const rows = await findUnits(database, q.data.q);
    return json({ items: rows.slice(0, 20), hayMas: rows.length > 20 });
  }
  const match =
    /^\/predios\/([^/]+)\/unidades(?:\/([^/]+)(\/relaciones(?:\/([^/]+)\/cerrar)?)?)?$/.exec(path);
  if (!match) return missing();
  const [, predio, id, relations, relationId] = match;
  if (!uuid.safeParse(predio).success || (id && !uuid.safeParse(id).success)) return invalid();
  if (!get && actor.rol === 'consulta')
    return failure(403, 'FORBIDDEN', 'Tu perfil no modifica unidades.');
  const selected = id
    ? await database
        .prepare(`SELECT ${unitFields} FROM unidad_web WHERE id=? AND predio_id=?`)
        .bind(id, predio)
        .first()
    : null;
  if (id && !selected) return missing();
  if (get) {
    if (relations) return readRelations(database, id, actor.rol !== 'consulta');
    return selected ? json(unit(selected)) : readUnits(database, predio);
  }
  return relations
    ? saveRelation(request, database, actor, predio, id, relationId)
    : saveUnit(request, database, actor, predio, selected);
}
