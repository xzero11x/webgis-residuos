import { z } from 'zod';
import {
  filterInput,
  predioInput,
  predioUpdate,
} from '../../../backend/src/modules/gestion/gestion.schema.ts';
import { failure, fixtureBlocked, json, readInput, testGuard, unavailable } from './http.mjs';
import { predioActivity } from './muestra.mjs';
import { fieldHistory } from './field.mjs';
import { findPeople, linkedPeople } from './people.mjs';
import { findUnits } from './units.mjs';

const pageSize = 30;
const fields = `id,codigo,direccion,sector,uso,observaciones,ubicacion,estado_ubicacion,
                evidencia_ubicacion,archivado,motivo_archivo,version,actualizado_en`;
const writeGuard = "EXISTS(SELECT 1 FROM cuenta WHERE id = ? AND activa = 1 AND rol <> 'consulta')";
const archiveGuard =
  "EXISTS(SELECT 1 FROM cuenta WHERE id = ? AND activa = 1 AND rol = 'administrador')";
const archiveInput = z
  .object({
    motivo: z.string().trim().min(5).max(1000),
    version: z.number().int().positive(),
    archivado: z.boolean(),
  })
  .strict();
const normalize = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const missing = () => failure(404, 'NOT_FOUND', 'Predio no encontrado.');
const conflict = () => failure(409, 'VERSION_CONFLICT', 'El estado cambió. Recarga la ficha.');

function invalid(error) {
  return json(
    {
      error: {
        code: 'INVALID_INPUT',
        message: 'Revisa los datos del predio.',
        fields: error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      },
    },
    400,
  );
}

function predio(row) {
  return {
    ...row,
    ubicacion: row.ubicacion === null ? null : JSON.parse(row.ubicacion),
    archivado: Boolean(row.archivado),
    fuente: 'Pruebas sintéticas de BAGUA MASTER; sin padrón municipal',
    fuente_codigo: 'SINTETICO-LOCAL-V1',
    sintetica: true,
  };
}

export async function searchPredios(database, url, personal = false, test = false) {
  const query = z
    .object({ q: z.string().trim().min(2).max(100) })
    .strict()
    .safeParse(Object.fromEntries(url.searchParams));
  if (!query.success) return invalid(query.error);
  const { q } = query.data;
  const { results } = await database
    .prepare(
      `SELECT id,codigo,direccion,sector,uso,estado_ubicacion,archivado,
        (SELECT count(*) FROM unidad_web u WHERE u.predio_id=p.id AND u.activa=1) AS unidades
       FROM predio p WHERE instr(busqueda, ?) > 0
       ORDER BY (codigo = ?) DESC,archivado,codigo,id LIMIT 7`,
    )
    .bind(normalize(q), q.toUpperCase())
    .all();
  return json({
    q,
    predios: results.map((row) => ({
      ...row,
      archivado: Boolean(row.archivado),
      sintetica: true,
    })),
    unidades: test ? await findUnits(database, q, 5) : [],
    personas: personal ? await findPeople(database, q, 6) : [],
    personasPermitidas: personal,
  });
}

async function list(database, url) {
  const parsed = filterInput.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return invalid(parsed.error);
  const { q, ubicacion, page, archivo, sector, servicio } = parsed.data;
  const archivado = archivo === 'todos' ? null : Number(archivo === 'archivados');
  const filters = [
    normalize(q),
    ubicacion ?? null,
    ubicacion ?? null,
    archivado,
    archivado,
    sector ?? null,
    sector ?? null,
    servicio ?? null,
    servicio ?? null,
    servicio ?? null,
  ];
  const where = `WHERE instr(busqueda, ?) > 0 AND (? IS NULL OR estado_ubicacion = ?)
    AND (? IS NULL OR archivado = ?) AND (? IS NULL OR sector = ?) AND (
      ? IS NULL OR EXISTS (SELECT 1 FROM participacion_web_actual a
        WHERE a.predio_id=predio.id AND a.servicio_id=? AND (a.hasta IS NULL OR a.hasta>=date('now','-5 hours')))
      OR EXISTS (SELECT 1 FROM muestra_predio m,json_each(m.datos,'$.asignaciones') a
        WHERE m.predio_id=predio.id AND m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)
        AND a.value->>'servicio_id'=? AND (a.value->>'hasta' IS NULL OR a.value->>'hasta'>=date('now','-5 hours')))
    )`;
  const [items, count, sectors] = await database.batch([
    database
      .prepare(`SELECT ${fields} FROM predio ${where} ORDER BY codigo,id LIMIT ? OFFSET ?`)
      .bind(...filters, pageSize, (page - 1) * pageSize),
    database.prepare(`SELECT count(*) AS total FROM predio ${where}`).bind(...filters),
    database.prepare(
      "SELECT DISTINCT sector FROM predio WHERE nullif(sector,'') IS NOT NULL ORDER BY sector",
    ),
  ]);
  return json({
    items: items.results.map(predio),
    total: count.results[0].total,
    page,
    pageSize,
    sectores: sectors.results.map((r) => r.sector),
  });
}

function values(input) {
  return [
    input.codigo,
    input.direccion,
    input.sector,
    input.uso,
    input.observaciones,
    input.ubicacion ? JSON.stringify(input.ubicacion) : null,
    input.estadoUbicacion,
    input.evidenciaUbicacion,
    normalize([input.codigo, input.direccion, input.sector ?? ''].join('\n')),
  ];
}

async function save(database, actor, data, id, version) {
  if (!id) {
    const row = await database
      .prepare(
        `INSERT INTO predio
         (id,codigo,direccion,sector,uso,observaciones,ubicacion,estado_ubicacion,evidencia_ubicacion,busqueda,responsable_id)
       SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${writeGuard} AND ${testGuard}
       ON CONFLICT(codigo) DO NOTHING RETURNING ${fields}`,
      )
      .bind(crypto.randomUUID(), ...values(data), actor.id, actor.id)
      .first();
    return row
      ? json(predio(row), 201)
      : failure(409, 'DUPLICATE_CODE', 'El código ya está registrado o el acceso cambió.');
  }
  const row = await database
    .prepare(
      `UPDATE predio SET codigo=?,direccion=?,sector=?,uso=?,observaciones=?,ubicacion=?,
        estado_ubicacion=?,evidencia_ubicacion=?,busqueda=?,responsable_id=?,version=version+1,
        actualizado_en=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id=? AND codigo=? AND version=? AND archivado=0 AND ${writeGuard} AND ${testGuard}
      RETURNING ${fields}`,
    )
    .bind(...values(data), actor.id, id, data.codigo, version, actor.id)
    .first();
  if (row) return json(predio(row));
  const current = await database
    .prepare('SELECT codigo, archivado FROM predio WHERE id=?')
    .bind(id)
    .first();
  if (!current) return missing();
  if (current.codigo !== data.codigo)
    return failure(409, 'ORIGIN_KEY_IMMUTABLE', 'El código de origen es estable.');
  if (current.archivado)
    return failure(409, 'PREDIO_ARCHIVED', 'Restaura el predio antes de editar sus datos.');
  return conflict();
}

export async function servePredios(request, database, actor, test) {
  const url = new URL(request.url);
  const match = /^\/api\/gestion\/predios(?:\/([^/]+)(?:\/(archivo|referencia))?)?$/.exec(
    url.pathname,
  );
  if (!match) return unavailable();
  const [, id, action] = match;
  if (id) {
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) return invalid(parsed.error);
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (!id) return list(database, url);
    if (action === 'archivo') return unavailable();
    const row = await database
      .prepare(`SELECT ${fields} FROM predio WHERE id = ?`)
      .bind(id)
      .first();
    if (!row) return missing();
    if (action === 'referencia') {
      const { codigo, ubicacion, estado_ubicacion, evidencia_ubicacion } = predio(row);
      return json({ id, codigo, ubicacion, estado_ubicacion, evidencia_ubicacion });
    }
    const privateAllowed = actor.rol !== 'consulta';
    const historial = privateAllowed
      ? (
          await database
            .prepare(
              `SELECT h.id, h.accion, h.creado_en, c.nombre AS responsable
           FROM historial_predio h JOIN cuenta c ON c.id=h.usuario_id
           WHERE h.predio_id=? ORDER BY h.id DESC LIMIT 100`,
            )
            .bind(id)
            .all()
        ).results
      : [];
    const activity = test
      ? await predioActivity(database, id)
      : { asignaciones: [], participaciones: [], entregas: [] };
    const visits = test ? await fieldHistory(database, id) : [];
    const deliveries = visits.flatMap((v) =>
      v.entregas.map((e, index) => ({
        id: `${v.id}-${index}`,
        fecha: v.fecha,
        servicio: v.servicio,
        material: e.material,
        cantidad: e.cantidad === null ? null : String(e.cantidad),
        unidad: e.cantidad === null ? null : 'kg',
        anulada: false,
        motivo_anulacion: null,
        observaciones: '',
        version: 1,
      })),
    );
    return json({
      predio: predio(row),
      personas: test && privateAllowed ? await linkedPeople(database, id) : [],
      ...activity,
      entregas: [...deliveries, ...activity.entregas].sort((a, b) =>
        b.fecha.localeCompare(a.fecha),
      ),
      historial: historial.map((row) => ({ ...row, id: String(row.id) })),
      personasPermitidas: privateAllowed,
    });
  }
  if (!test) return fixtureBlocked();
  if (actor.rol === 'consulta' || (action === 'archivo' && actor.rol !== 'administrador'))
    return failure(403, 'FORBIDDEN', 'Tu perfil no puede modificar este registro.');
  if (request.method === 'POST' && action === 'archivo') {
    const parsed = archiveInput.safeParse(await readInput(request));
    if (!parsed.success) return invalid(parsed.error);
    const { archivado, motivo, version } = parsed.data;
    const archived = Number(archivado);
    const row = await database
      .prepare(
        `UPDATE predio SET archivado=?,motivo_archivo=?,responsable_id=?,version=version+1,
          actualizado_en=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id=? AND version=? AND archivado<>? AND ${archiveGuard} AND ${testGuard}
        RETURNING ${fields}`,
      )
      .bind(archived, motivo, actor.id, id, version, archived, actor.id)
      .first();
    if (row) return json(predio(row));
    const current = await database.prepare('SELECT id FROM predio WHERE id=?').bind(id).first();
    return current ? conflict() : missing();
  }
  if (request.method === 'POST' && !id) {
    const parsed = predioInput.safeParse(await readInput(request, 16_384));
    return parsed.success ? save(database, actor, parsed.data) : invalid(parsed.error);
  }
  if (request.method === 'PUT' && id && !action) {
    const parsed = predioUpdate.safeParse(await readInput(request, 16_384));
    return parsed.success
      ? save(database, actor, parsed.data.datos, id, parsed.data.version)
      : invalid(parsed.error);
  }
  return unavailable();
}
