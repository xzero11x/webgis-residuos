import { z } from 'zod';
import { linkInput, personInput } from '../../../backend/src/modules/gestion/gestion.schema.ts';
import { failure, fixtureBlocked, json, readInput, testGuard } from './http.mjs';

const origin = "'Pruebas sintéticas de BAGUA MASTER' AS fuente,1 AS sintetica";
const writer = "EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')";
const invalid = () => failure(400, 'INVALID_INPUT', 'Revisa la persona, el predio y el periodo.');
const missing = () => failure(404, 'NOT_FOUND', 'Registro no encontrado.');
const closeInput = z
  .object({ hasta: z.iso.date(), motivo: z.string().trim().min(5).max(1000) })
  .strict();

export async function findPeople(database, q, limit = 50) {
  const { results } = await database
    .prepare(
      `SELECT id,codigo,nombre,tipo,${origin},
    (SELECT count(DISTINCT v.predio_id) FROM vinculo_predio_actual v WHERE v.persona_id=p.id) AS predios
    FROM persona_web p WHERE instr(lower(codigo),lower(?))>0 OR instr(lower(nombre),lower(?))>0
      OR documento=? OR ?='' ORDER BY (codigo=? COLLATE NOCASE) DESC,nombre,id LIMIT ?`,
    )
    .bind(q, q, /^(?:\d{8}|\d{11})$/.test(q) ? q : null, q, q, limit)
    .all();
  return results.map((p) => ({ ...p, sintetica: true }));
}

export async function linkedPeople(database, id) {
  const { results } = await database
    .prepare(
      `SELECT v.id,v.persona_id,v.tipo,v.desde,v.hasta,v.evidencia,
    p.codigo,p.nombre,p.tipo AS tipo_persona FROM vinculo_predio_actual v
    JOIN persona_web p ON p.id=v.persona_id WHERE v.predio_id=? ORDER BY v.desde DESC,v.id LIMIT 100`,
    )
    .bind(id)
    .all();
  return results;
}

async function personDossier(database, id) {
  const [p, links, units] = await database.batch([
    database
      .prepare(
        `SELECT id,codigo,nombre,tipo,${origin},CASE WHEN documento IS NOT NULL THEN
      substr('••••••••',1,length(documento)-3)||substr(documento,-3) END AS documento FROM persona_web WHERE id=?`,
      )
      .bind(id),
    database
      .prepare(
        `SELECT v.id,v.tipo,v.desde,v.hasta,v.evidencia,p.id AS predio_id,p.codigo,p.direccion,p.sector,p.estado_ubicacion,p.archivado,p.ubicacion
      FROM vinculo_predio_actual v JOIN predio p ON p.id=v.predio_id WHERE v.persona_id=?
      ORDER BY v.desde DESC,v.id LIMIT 100`,
      )
      .bind(id),
    database
      .prepare(
        `SELECT r.id,r.tipo,r.desde,r.hasta,r.evidencia,u.id AS unidad_id,u.codigo AS unidad_codigo,
      u.nombre AS unidad_nombre,u.tipo AS unidad_tipo,u.activa AS unidad_activa,p.id AS predio_id,p.codigo,p.direccion,p.archivado,p.ubicacion
      FROM relacion_unidad_web r JOIN unidad_web u ON u.id=r.unidad_id JOIN predio p ON p.id=u.predio_id
      WHERE r.persona_id=? ORDER BY r.desde DESC,r.id LIMIT 101`,
      )
      .bind(id),
  ]);
  const persona = p.results[0];
  if (!persona) return missing();
  return json({
    persona: { ...persona, sintetica: true },
    vinculos: links.results.map((v) => ({
      ...v,
      archivado: Boolean(v.archivado),
      ubicacion: JSON.parse(v.ubicacion),
    })),
    unidades: units.results.slice(0, 100).map((u) => ({
      ...u,
      archivado: Boolean(u.archivado),
      ubicacion: JSON.parse(u.ubicacion),
      unidad_activa: Boolean(u.unidad_activa),
    })),
    masUnidades: units.results.length > 100,
    limite: 100,
  });
}

function createPerson(database, id, data, actor) {
  return database
    .prepare(
      `INSERT INTO persona_web(id,codigo,nombre,tipo,responsable_id)
    SELECT ?,?,?,?,? WHERE ${testGuard} AND ${writer} RETURNING id,codigo,nombre,tipo`,
    )
    .bind(id, data.codigo.toUpperCase(), data.nombre, data.tipo, actor.id, actor.id);
}

function writeError(error) {
  const message = String(error?.message ?? '');
  if (message.includes('PERIOD_OVERLAP'))
    return failure(409, 'PERIOD_OVERLAP', 'Ya existe un vínculo con vigencia superpuesta.');
  if (message.includes('PREDIO_ARCHIVED'))
    return failure(409, 'PREDIO_ARCHIVED', 'Restaura el predio para registrar vínculos.');
  if (message.includes('UNIQUE constraint failed'))
    return failure(409, 'DUPLICATE_CODE', 'El código de la persona ya existe.');
  if (message.includes('FOREIGN KEY constraint failed')) return missing();
  return failure(500, 'WRITE_FAILED', 'No se pudo guardar el vínculo o la persona.');
}

export async function servePeople(request, database, actor, path, test) {
  if (actor.rol === 'consulta')
    return failure(403, 'FORBIDDEN', 'Tu perfil no tiene acceso a personas.');
  if (!test) return fixtureBlocked();
  if (request.method === 'GET') {
    if (path === '/personas') {
      const q = z
        .string()
        .trim()
        .max(120)
        .safeParse(new URL(request.url).searchParams.get('q') ?? '');
      return q.success ? json({ items: await findPeople(database, q.data) }) : invalid();
    }
    const id = /^\/personas\/([^/]+)\/predios$/.exec(path)?.[1];
    return z.uuid().safeParse(id).success ? personDossier(database, id) : invalid();
  }
  if (request.method === 'POST' && path === '/personas') {
    const person = personInput.safeParse(await readInput(request));
    if (!person.success || person.data.nombre.length < 2) return invalid();
    try {
      const row = await createPerson(database, crypto.randomUUID(), person.data, actor).first();
      return row ? json(row, 201) : failure(403, 'FORBIDDEN', 'El acceso cambió.');
    } catch (error) {
      return writeError(error);
    }
  }
  return missing();
}

export async function servePropertyLinks(request, database, actor, property, linkId, test) {
  if (actor.rol === 'consulta') return failure(403, 'FORBIDDEN', 'Tu perfil no modifica vínculos.');
  if (!test) return fixtureBlocked();
  if (request.method !== 'POST') return missing();
  if (!z.uuid().safeParse(property).success || (linkId && !z.uuid().safeParse(linkId).success))
    return invalid();
  try {
    if (linkId) {
      const data = closeInput.safeParse(await readInput(request));
      if (!data.success) return invalid();
      const row = await database
        .prepare(
          `UPDATE vinculo_web SET hasta=?,motivo_cierre=?,responsable_id=?
        WHERE id=? AND predio_id=? AND hasta IS NULL AND desde<=? AND ${testGuard} AND ${writer}
          AND EXISTS(SELECT 1 FROM predio p WHERE p.id=predio_id AND p.archivado=0) RETURNING id,hasta`,
        )
        .bind(
          data.data.hasta,
          data.data.motivo,
          actor.id,
          linkId,
          property,
          data.data.hasta,
          actor.id,
        )
        .first();
      return row
        ? json(row)
        : failure(409, 'LINK_CONFLICT', 'El vínculo cambió o no admite esa fecha de cierre.');
    }
    const input = linkInput.safeParse(await readInput(request));
    if (!input.success || (input.data.persona && input.data.persona.nombre.length < 2))
      return invalid();
    const d = input.data;
    const personId = d.personaId ?? crypto.randomUUID();
    const statements = d.persona ? [createPerson(database, personId, d.persona, actor)] : [];
    statements.push(
      database
        .prepare(
          `INSERT INTO vinculo_web(id,predio_id,persona_id,tipo,desde,hasta,evidencia,responsable_id)
      SELECT ?,?,?,?,?,?,?,? WHERE ${testGuard} AND ${writer} RETURNING id,persona_id,desde,hasta`,
        )
        .bind(
          crypto.randomUUID(),
          property,
          personId,
          d.tipo,
          d.periodo.desde,
          d.periodo.hasta,
          d.periodo.evidencia,
          actor.id,
          actor.id,
        ),
    );
    const applied = await database.batch(statements);
    const row = applied.at(-1).results[0];
    return row ? json(row, 201) : failure(403, 'FORBIDDEN', 'El acceso cambió.');
  } catch (error) {
    return writeError(error);
  }
}
