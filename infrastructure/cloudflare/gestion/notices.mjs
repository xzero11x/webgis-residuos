import { z } from 'zod';
import { failure, fixtureBlocked, json, readInput, testGuard } from './http.mjs';
import { serveSnapshot } from '../snapshots.mjs';

const noticeInput = z
  .object({
    tipo: z.enum(['suspension', 'cambio_horario', 'informativo']),
    titulo: z.string().trim().min(5).max(120),
    mensaje: z.string().trim().min(5).max(600),
    programaciones: z.array(z.string().trim().min(2).max(40)).max(20).default([]),
    desde: z.iso.date(),
    hasta: z.iso.date(),
  })
  .strict()
  .refine((p) => p.desde <= p.hasta && new Set(p.programaciones).size === p.programaciones.length);
const filter = z.object({ todos: z.enum(['0', '1']).default('0') }).strict();
const reason = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
const writable = "EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')";
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const invalid = () => failure(400, 'INVALID_INPUT', 'Revisa los datos y el periodo del aviso.');

export function offset(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export async function activeNotices(db, from, through = offset(from, 7)) {
  const { results } = await db
    .prepare(
      `SELECT id,tipo,titulo,mensaje,programaciones,desde,hasta
    FROM aviso_web WHERE retirado_en IS NULL AND hasta>=? AND desde<=?
    ORDER BY desde,creado_en,id`,
    )
    .bind(from, through)
    .all();
  return results.map((row) => ({ ...row, programaciones: JSON.parse(row.programaciones) }));
}

export const matchesNotice = (notice, id) =>
  !notice.programaciones.length || notice.programaciones.includes(id);
export const suspended = (notices, date, id) =>
  notices.some(
    (n) => n.tipo === 'suspension' && n.desde <= date && n.hasta >= date && matchesNotice(n, id),
  );

export async function serveNotices(request, env, actor, path, test) {
  if (!test) return fixtureBlocked();
  const db = env.GESTION_DB;
  if (request.method === 'GET' && path === '/avisos') {
    const q = filter.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!q.success) return invalid();
    const { results } = await db
      .prepare(
        `SELECT id,tipo,titulo,mensaje,programaciones,desde,hasta,
      retirado_en IS NOT NULL AS retirado,motivo_retiro AS motivoRetiro,creado_en AS creadoEn,
      'Equipo de ensayo' AS publicadoPor FROM aviso_web
      WHERE ?=1 OR (retirado_en IS NULL AND hasta>=?) ORDER BY desde DESC,creado_en DESC,id LIMIT 200`,
      )
      .bind(Number(q.data.todos === '1'), offset(today(), -30))
      .all();
    return json({
      items: results.map((row) => ({
        ...row,
        programaciones: JSON.parse(row.programaciones),
        retirado: Boolean(row.retirado),
      })),
    });
  }
  if (request.method !== 'POST')
    return failure(404, 'NOT_FOUND', 'Operación de aviso no disponible.');
  if (actor.rol === 'consulta') return failure(403, 'FORBIDDEN', 'Tu perfil es de consulta.');
  if (path === '/avisos') {
    const q = noticeInput.safeParse(await readInput(request));
    if (!q.success || q.data.hasta < today()) return invalid();
    const d = q.data;
    if (d.programaciones.length) {
      const data = await serveSnapshot(
        new Request(request.url),
        env.PREVIEW_DATA ?? env.ASSETS,
        'operacion/programaciones',
      );
      if (!data.ok)
        return failure(503, 'SCHEDULE_UNAVAILABLE', 'No se pudo confirmar la programación.');
      const known = new Set((await data.json()).items.map((p) => p.id));
      if (d.programaciones.some((p) => !known.has(p)))
        return failure(400, 'UNKNOWN_PROGRAM', 'La programación indicada no existe.');
    }
    const row = await db
      .prepare(
        `INSERT INTO aviso_web(id,tipo,titulo,mensaje,programaciones,desde,hasta,responsable_id)
      SELECT ?,?,?,?,?,?,?,? WHERE ${writable} AND ${testGuard} RETURNING id,tipo,titulo,desde,hasta`,
      )
      .bind(
        crypto.randomUUID(),
        d.tipo,
        d.titulo,
        d.mensaje,
        JSON.stringify(d.programaciones),
        d.desde,
        d.hasta,
        actor.id,
        actor.id,
      )
      .first();
    return row ? json(row, 201) : failure(403, 'FORBIDDEN', 'El permiso cambió.');
  }
  const id = /^\/avisos\/([^/]+)\/retirar$/.exec(path)?.[1];
  const q = reason.safeParse(await readInput(request));
  if (!z.uuid().safeParse(id).success || !q.success) return invalid();
  const row = await db
    .prepare(
      `UPDATE aviso_web SET retirado_en=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    retirado_por=?,motivo_retiro=? WHERE id=? AND retirado_en IS NULL
      AND ${writable} AND ${testGuard} RETURNING id`,
    )
    .bind(actor.id, q.data.motivo, id, actor.id)
    .first();
  return row
    ? new Response(null, { status: 204 })
    : failure(404, 'NOT_FOUND', 'Aviso no disponible.');
}
