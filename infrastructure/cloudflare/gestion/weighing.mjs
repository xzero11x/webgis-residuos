import { z } from 'zod';
import { failure, fixtureBlocked, json, readInput, testGuard } from './http.mjs';

const vehicle = {
  placa: 'ENSAYO-01',
  descripcion: 'Vehículo de ensayo',
  tipo: 'compactador',
  taraKg: 8500,
  activo: true,
};
const writer = "EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')";
const dateRange = z
  .object({ desde: z.iso.date().optional(), hasta: z.iso.date().optional() })
  .strict();
const ticket = z
  .object({
    ejecucionId: z.uuid().nullable().default(null),
    destino: z.literal('relleno').default('relleno'),
    fecha: z.iso.date(),
    hora: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .default(null),
    ticket: z.string().trim().min(2).max(40),
    vehiculo: z.literal(vehicle.descripcion),
    pesoBrutoKg: z.number().positive().max(60000),
    taraKg: z.number().min(0).max(40000),
    observaciones: z.string().trim().max(300).default(''),
  })
  .strict()
  .refine((d) => d.pesoBrutoKg > d.taraKg);
const reason = z.object({ motivo: z.string().trim().min(5).max(300) }).strict();
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Lima',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const bad = () =>
  failure(400, 'INVALID_INPUT', 'Revisa la fecha, el ticket y los valores de pesaje.');

async function list(db, url) {
  const q = dateRange.safeParse(Object.fromEntries(url.searchParams));
  if (!q.success) return bad();
  const hasta = q.data.hasta ?? today();
  const start = new Date(`${hasta}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 14);
  const desde = q.data.desde ?? start.toISOString().slice(0, 10);
  if (desde > hasta) return bad();
  const [tickets, pending] = await db.batch([
    db
      .prepare(
        `SELECT w.id,w.ticket,w.fecha,w.hora,w.vehiculo,w.destino,
      w.bruto AS pesoBrutoKg,w.tara AS taraKg,w.neto AS pesoNetoKg,w.observaciones,
      w.ejecucion_id AS ejecucionId,r.programa->>'nombre' AS ruta,'Equipo de ensayo' AS registradoPor
      FROM pesaje_web w LEFT JOIN recorrido_web r ON r.id=w.ejecucion_id
      WHERE w.anulado_en IS NULL AND w.fecha BETWEEN ? AND ?
      ORDER BY w.fecha DESC,w.hora DESC,w.id LIMIT 300`,
      )
      .bind(desde, hasta),
    db
      .prepare(
        `SELECT r.id AS ejecucionId,r.fecha,r.programa->>'nombre' AS ruta,
      count(e.id) AS llegadas,max(e.momento) AS ultimaLlegada,
      (SELECT count(*) FROM pesaje_web w WHERE w.ejecucion_id=r.id AND w.anulado_en IS NULL) AS tickets
      FROM recorrido_web r JOIN recorrido_evento_web e ON r.id=e.recorrido_id AND e.tipo='llegada'
      WHERE r.fecha BETWEEN ? AND ? AND r.programa->>'destino'='relleno'
      GROUP BY r.id HAVING llegadas>tickets ORDER BY r.fecha DESC,r.programacion_id`,
      )
      .bind(desde, hasta),
  ]);
  return json({
    desde,
    hasta,
    items: tickets.results,
    pendientes: pending.results.map((p) => ({
      ...p,
      vehiculo: vehicle.descripcion,
      placa: vehicle.placa,
      ultimaLlegada: time.format(new Date(p.ultimaLlegada)),
    })),
  });
}

export async function serveWeighing(request, db, actor, path, test) {
  if (!test) return fixtureBlocked();
  if (request.method === 'GET') {
    if (path === '/vehiculos') return json({ items: [vehicle] });
    if (path === '/pesajes') return list(db, new URL(request.url));
  }
  if (request.method !== 'POST')
    return failure(404, 'NOT_FOUND', 'Operación de pesaje no disponible.');
  if (actor.rol === 'consulta') return failure(403, 'FORBIDDEN', 'Tu perfil es de consulta.');
  if (path === '/pesajes') {
    const parsed = ticket.safeParse(await readInput(request));
    if (!parsed.success || parsed.data.fecha > today()) return bad();
    const d = parsed.data;
    try {
      const row = await db
        .prepare(
          `INSERT INTO pesaje_web(id,ejecucion_id,destino,fecha,hora,ticket,vehiculo,
        bruto,tara,observaciones,responsable_id) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${writer} AND ${testGuard}
        RETURNING id,ticket,neto AS pesoNetoKg`,
        )
        .bind(
          crypto.randomUUID(),
          d.ejecucionId,
          d.destino,
          d.fecha,
          d.hora,
          d.ticket,
          d.vehiculo,
          d.pesoBrutoKg,
          d.taraKg,
          d.observaciones,
          actor.id,
          actor.id,
        )
        .first();
      return row ? json(row, 201) : failure(403, 'FORBIDDEN', 'El permiso cambió.');
    } catch (error) {
      if (String(error?.message).includes('NO_PENDING_ARRIVAL'))
        return failure(
          409,
          'NO_PENDING_ARRIVAL',
          'El recorrido no tiene una llegada al relleno pendiente.',
        );
      if (String(error?.message).includes('UNIQUE constraint'))
        return failure(409, 'DUPLICATE', 'El número de ticket ya está registrado.');
      throw error;
    }
  }
  const id = /^\/pesajes\/([^/]+)\/anular$/.exec(path)?.[1];
  const parsed = reason.safeParse(await readInput(request));
  if (!z.uuid().safeParse(id).success || !parsed.success) return bad();
  const row = await db
    .prepare(
      `UPDATE pesaje_web SET anulado_en=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    anulado_por=?,motivo_anulacion=? WHERE id=? AND anulado_en IS NULL
      AND ${writer} AND ${testGuard} RETURNING id`,
    )
    .bind(actor.id, parsed.data.motivo, id, actor.id)
    .first();
  return row
    ? new Response(null, { status: 204 })
    : failure(404, 'NOT_FOUND', 'Ticket no disponible.');
}
