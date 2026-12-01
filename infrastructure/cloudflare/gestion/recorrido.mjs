import { z } from 'zod';
import { failure, fixtureBlocked, json, readInput, testGuard } from './http.mjs';
import { serveSnapshot } from '../snapshots.mjs';
import { activeNotices, offset as shiftDay, suspended } from './notices.mjs';

const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' });
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Lima',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const destination = {
  convencional: 'relleno',
  comercial: 'relleno',
  organicos: 'planta',
  reciclables: 'acopio',
};
const writer = "EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')";
const coordinates = {
  lon: z.number().min(-78.75).max(-78.3).optional(),
  lat: z.number().min(-5.9).max(-5.4).optional(),
  precision: z.number().min(0).max(5000).optional(),
};
const start = z
  .object({
    clave: z.uuid(),
    programacionId: z.string().min(2).max(40),
    fecha: z.iso.date(),
    momento: z.iso.datetime({ offset: true }),
    vehiculo: z.string().max(80).optional(),
    ...coordinates,
  })
  .strict();
const event = z
  .object({
    clave: z.uuid(),
    tipo: z.enum(['paso', 'llegada']),
    momento: z.iso.datetime({ offset: true }),
    puntoId: z.string().min(2).max(60).optional(),
    nota: z.string().trim().max(300).optional(),
    ...coordinates,
  })
  .strict()
  .refine((value) => Boolean(value.puntoId) === (value.tipo === 'paso'));
const cause = z.object({ motivo: z.string().trim().min(3).max(300) }).strict();
const empty = z.object({}).strict();
const bad = () => failure(400, 'INVALID_INPUT', 'Revisa la fecha y los datos de la ruta.');
const missing = () => failure(404, 'NOT_FOUND', 'No se encontró el recorrido.');
const blocked = () => failure(403, 'FORBIDDEN', 'Tu perfil no puede registrar en este recorrido.');
const conflict = (message = 'El estado cambió. Recarga el recorrido.') =>
  failure(409, 'ROUTE_CONFLICT', message);

function moment(date, text) {
  const at = new Date(text).getTime();
  const from = Date.parse(`${date}T00:00:00-05:00`);
  const until = Date.parse(`${shiftDay(date, 1)}T12:00:00-05:00`);
  return at >= from && at <= until && at <= Date.now() + 5 * 60_000
    ? new Date(at).toISOString()
    : null;
}

const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;

async function programs(request, env, date = null) {
  const response = await serveSnapshot(
    request,
    env.PREVIEW_DATA ?? env.ASSETS,
    'operacion/programaciones',
  );
  if (!response.ok) return null;
  const { items } = await response.json();
  return items
    .filter(
      (item) =>
        (!date || item.dias.includes(weekdayOf(date))) && Object.hasOwn(destination, item.servicio),
    )
    .map(({ puntos, puntosControl, ...item }) => ({
      ...item,
      puntos: puntosControl ?? (Array.isArray(puntos) ? puntos : []),
      destino: destination[item.servicio],
    }));
}

const dateExecutions = (db, date) =>
  db.prepare('SELECT * FROM recorrido_web WHERE fecha=? ORDER BY programacion_id').bind(date).all();
const findExecution = (db, id) =>
  db.prepare('SELECT * FROM recorrido_web WHERE id=?').bind(id).first();
const routeEvents = (db, id) =>
  db
    .prepare(
      `SELECT id,tipo,momento,punto_id AS puntoId,registrado_en AS registradoEn
    FROM recorrido_evento_web WHERE recorrido_id=? AND tipo IN ('paso','llegada')
    ORDER BY momento,registrado_en,id`,
    )
    .bind(id)
    .all();

async function readEvents(db, row, program) {
  const { results } = await routeEvents(db, row.id);
  return [
    {
      id: row.id,
      tipo: 'salida',
      momento: row.salida,
      puntoId: null,
      destino: null,
      registradoEn: row.creado_en,
    },
    ...results.map((item) => ({
      ...item,
      destino: item.tipo === 'llegada' ? program.destino : null,
    })),
  ];
}

function delay(eventTime, planned) {
  const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  return minutes(timeFormat.format(new Date(eventTime))) - minutes(planned);
}

async function startRoute(request, db, env, actor, today) {
  const data = start.safeParse(await readInput(request));
  if (!data.success) return bad();
  const { clave, fecha, programacionId } = data.data;
  const at = moment(fecha, data.data.momento);
  if (!at || fecha > today || fecha < shiftDay(today, -3)) return bad();
  const replay = await findExecution(db, clave);
  if (replay)
    return replay.conductor_id === actor.id &&
      replay.fecha === fecha &&
      replay.programacion_id === programacionId &&
      replay.salida === at
      ? json({ id: clave, estado: replay.estado, repetida: true })
      : conflict('La clave de salida está en uso.');
  // El pedido POST ya fue consumido, la programación se obtiene con una petición independiente.
  const options = await programs(new Request(request.url), env, fecha);
  if (!options)
    return failure(503, 'SCHEDULE_UNAVAILABLE', 'No se pudo consultar la programación.');
  const program = options.find((p) => p.id === programacionId);
  if (!program)
    return failure(404, 'SCHEDULE_NOT_FOUND', 'La ruta no está programada para ese día.');
  let row;
  try {
    row = await db
      .prepare(
        `INSERT INTO recorrido_web(id,programacion_id,fecha,programa,conductor_id,salida)
    SELECT ?,?,?,?,?,? WHERE ${writer} AND ${testGuard}
    ON CONFLICT DO NOTHING RETURNING id,estado,fecha`,
      )
      .bind(clave, program.id, fecha, JSON.stringify(program), actor.id, at, actor.id)
      .first();
  } catch (error) {
    if (String(error?.message).includes('ROUTE_SUSPENDED'))
      return conflict('La ruta está suspendida por un aviso vigente.');
    throw error;
  }
  if (row) return json(row, 201);
  const concurrent = await findExecution(db, clave);
  return concurrent?.conductor_id === actor.id &&
    concurrent.fecha === fecha &&
    concurrent.programacion_id === programacionId &&
    concurrent.salida === at
    ? json({ id: clave, estado: concurrent.estado, repetida: true })
    : conflict('La ruta ya tiene una salida o tu acceso cambió.');
}

async function addEvent(request, db, actor, id, action) {
  const input = await readInput(request);
  const parsed = (
    action === 'eventos' ? event : action === 'interrumpir' ? cause : empty
  ).safeParse(input);
  if (!parsed.success) return bad();
  const row = await findExecution(db, id);
  if (!row) return missing();
  if (actor.rol !== 'administrador' && row.conductor_id !== actor.id) return blocked();
  const data = parsed.data;
  const at = moment(row.fecha, data.momento ?? new Date().toISOString());
  if (!at || at < row.salida) return bad();
  const tipo = data.tipo ?? action;
  const key = data.clave ?? crypto.randomUUID();
  const point = data.puntoId ?? null;
  const replay = () =>
    db.prepare('SELECT * FROM recorrido_evento_web WHERE id=?').bind(key).first();
  const matches = (candidate) =>
    candidate?.actor_id === actor.id &&
    candidate.recorrido_id === id &&
    candidate.tipo === tipo &&
    candidate.punto_id === point &&
    candidate.momento === at;
  const prior = await replay();
  if (prior) return matches(prior) ? json({ id: key, tipo, repetido: true }) : conflict();
  const program = JSON.parse(row.programa);
  if (point && !program.puntos.some((p) => p.id === point))
    return failure(400, 'UNKNOWN_POINT', 'El punto no pertenece a esta ruta.');
  try {
    const saved = await db
      .prepare(
        `INSERT INTO recorrido_evento_web(id,recorrido_id,actor_id,tipo,momento,punto_id,motivo)
      SELECT ?,?,?,?,?,?,? WHERE ${testGuard} RETURNING id,tipo,momento,punto_id AS puntoId`,
      )
      .bind(key, id, actor.id, tipo, at, point, data.motivo ?? null)
      .first();
    if (!saved) return fixtureBlocked();
    return json(
      { ...saved, destino: tipo === 'llegada' ? program.destino : null },
      action === 'eventos' ? 201 : 200,
    );
  } catch (error) {
    const concurrent = data.clave && (await replay());
    if (matches(concurrent)) return json({ id: key, tipo, repetido: true });
    if (/INVALID_ROUTE_EVENT|UNIQUE constraint/.test(String(error?.message)))
      return conflict('El estado cambió o ya se registró ese punto de control.');
    throw error;
  }
}

async function detail(db, id) {
  const row = await findExecution(db, id);
  if (!row) return missing();
  const program = JSON.parse(row.programa);
  const [events, { results: pesajes }] = await Promise.all([
    readEvents(db, row, program),
    db
      .prepare(
        `SELECT id,ticket,hora,bruto AS pesoBrutoKg,tara AS taraKg,neto AS pesoNetoKg
      FROM pesaje_web WHERE ejecucion_id=? AND anulado_en IS NULL ORDER BY fecha,hora,id`,
      )
      .bind(id)
      .all(),
  ]);
  const steps = new Map(
    events.filter((item) => item.tipo === 'paso').map((item) => [item.puntoId, item]),
  );
  return json({
    ...program,
    id,
    fecha: row.fecha,
    estado: row.estado,
    motivoInterrupcion: row.motivo,
    conductor: 'Equipo de ensayo',
    puntos: program.puntos.map((p) => {
      const at = steps.get(p.id)?.momento ?? null;
      return {
        ...p,
        base: 'Programación de ensayo',
        momento: at,
        atraso: at ? delay(at, p.hora) : null,
        distanciaM: null,
      };
    }),
    eventos: events,
    pesajes,
  });
}

function boardRow(program, row, events, historic) {
  const now = delay(new Date().toISOString(), program.horaInicio);
  const steps = events.filter((item) => item.tipo === 'paso');
  const last = steps.at(-1);
  const point = last ? program.puntos.find((p) => p.id === last.puntoId) : null;
  const arrivals = events.filter((item) => item.tipo === 'llegada');
  return {
    ...program,
    ejecucionId: row?.id ?? null,
    estado: row?.estado ?? null,
    motivoInterrupcion: row?.motivo ?? null,
    conductor: row ? 'Equipo de ensayo' : null,
    salida: row?.salida ?? null,
    atrasoSalida: row ? delay(row.salida, program.horaInicio) : null,
    puntos: program.puntos.length,
    pasados: steps.length,
    ultimoOrden: point?.orden ?? null,
    ultimoPunto: point?.nombre ?? null,
    ultimoMomento: last?.momento ?? null,
    ultimoAtraso: point && last ? delay(last.momento, point.hora) : null,
    llegadas: arrivals.length,
    llegada: arrivals.at(-1)?.momento ?? null,
    tickets: 0,
    netoKg: 0,
    lon: null,
    lat: null,
    situacion:
      row?.estado ??
      (historic
        ? 'no_ejecutada'
        : now >= 20
          ? 'sin_iniciar'
          : now >= -20
            ? 'por_iniciar'
            : 'pendiente'),
  };
}

async function board(request, env, today) {
  const db = env.GESTION_DB;
  const date = new URL(request.url).searchParams.get('fecha') ?? today;
  const earliest = shiftDay(today, -13);
  if (!z.iso.date().safeParse(date).success || date < earliest || date > today) return bad();
  const [items, { results }, old, visits, { results: weights }, notices] = await Promise.all([
    programs(request, env, date),
    dateExecutions(db, date),
    serveSnapshot(request, env.PREVIEW_DATA ?? env.ASSETS, `operacion/${date}`),
    db.prepare('SELECT count(*) AS visitas FROM visita_web WHERE fecha=?').bind(date).first(),
    db
      .prepare(
        `SELECT ejecucion_id,count(*) AS tickets,total(neto) AS netoKg
      FROM pesaje_web WHERE anulado_en IS NULL AND fecha BETWEEN ? AND ? GROUP BY ejecucion_id`,
      )
      .bind(date, today)
      .all(),
    activeNotices(db, date, date),
  ]);
  if (!items) return failure(503, 'SCHEDULE_UNAVAILABLE', 'No se pudo consultar la programación.');
  const prior = old.ok ? await old.json() : {};
  const fixed = new Map(results.map((row) => [row.programacion_id, row]));
  const candidates = [
    ...items,
    ...results
      .filter((row) => !items.some((p) => p.id === row.programacion_id))
      .map((row) => JSON.parse(row.programa)),
  ];
  const historic = date < today;
  const rows = await Promise.all(
    candidates.map(async (p) => {
      const row = fixed.get(p.id);
      if (row) {
        const program = JSON.parse(row.programa);
        const result = boardRow(program, row, await readEvents(db, row, program), historic);
        const weight = weights.find((item) => item.ejecucion_id === row.id);
        return weight ? { ...result, tickets: weight.tickets, netoKg: weight.netoKg } : result;
      }
      if (suspended(notices, date, p.id))
        return { ...boardRow(p, null, [], historic), situacion: 'suspendida' };
      const sample = prior.rutas?.find(
        (item) => item.ruta === p.ruta && item.servicio === p.servicio,
      );
      return historic && sample
        ? { ...sample, id: p.id, ejecucionId: null }
        : boardRow(p, null, [], historic);
    }),
  );
  const alerts = rows
    .filter((r) => r.situacion === 'interrumpida' || r.situacion === 'sin_iniciar')
    .map((r) => ({
      tipo: r.situacion,
      nivel: 'alta',
      texto: `${r.nombre} · ${r.motivoInterrupcion ?? 'Sin salida registrada'}`,
      ejecucionId: r.ejecucionId,
      programacionId: r.id,
    }));
  const week = prior.semana ?? [];
  if (!historic) {
    const current = {
      fecha: date,
      programadas: rows.filter((r) => r.situacion !== 'suspendida').length,
      ejecutadas: rows.filter((r) => r.ejecucionId).length,
      completadas: rows.filter((r) => r.situacion === 'completada').length,
      pasos: rows.reduce((sum, r) => sum + r.pasados, 0),
      puntuales: 0,
      kg: weights.reduce((sum, item) => sum + item.netoKg, 0),
    };
    const actual = await Promise.all(
      results.map(async (row) => {
        const p = JSON.parse(row.programa);
        return (await readEvents(db, row, p)).filter(
          (e) =>
            e.tipo === 'paso' &&
            Math.abs(delay(e.momento, p.puntos.find((point) => point.id === e.puntoId).hora)) <= 15,
        ).length;
      }),
    );
    current.puntuales = actual.reduce((sum, value) => sum + value, 0);
    week.push(current);
  }
  return json({
    fecha: date,
    hoy: today,
    desde: earliest,
    hasta: today,
    rutas: rows,
    alertas: alerts,
    semana: [...new Map(week.map((entry) => [entry.fecha, entry])).values()].sort((a, b) =>
      a.fecha.localeCompare(b.fecha),
    ),
    visitas: [...(historic ? (prior.visitas ?? []) : []), visits],
    avisos: notices,
  });
}

const periodInput = z
  .object({
    desde: z.iso.date().optional(),
    hasta: z.iso.date().optional(),
    programacion: z.string().min(2).max(40).optional(),
    page: z.coerce.number().int().min(1).max(2000).default(1),
  })
  .strict();
const countedRuns = `SELECT r.*,
  (SELECT json_group_array(json_object('punto',e.punto_id,'at',e.momento)) FROM recorrido_evento_web e
    WHERE e.recorrido_id=r.id AND e.tipo='paso') AS pasos,
  (SELECT count(*) FROM recorrido_evento_web e WHERE e.recorrido_id=r.id AND e.tipo='llegada') AS viajes,
  (SELECT max(e.momento) FROM recorrido_evento_web e WHERE e.recorrido_id=r.id AND e.tipo='llegada') AS llegada,
  (SELECT total(neto) FROM pesaje_web w WHERE w.ejecucion_id=r.id AND w.anulado_en IS NULL) AS netoKg
  FROM recorrido_web r WHERE r.fecha BETWEEN ? AND ?`;

function stats(row) {
  const p = JSON.parse(row.programa);
  const points = new Map(p.puntos.map((x) => [x.id, x.hora]));
  const delays = JSON.parse(row.pasos).map((x) => delay(x.at, points.get(x.punto)));
  return { ...row, name: p.nombre, delays, pointCount: p.puntos.length };
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

async function period(request, env, today, path) {
  const search = new URL(request.url).searchParams;
  const q = periodInput.safeParse(Object.fromEntries(search));
  if (!q.success) return bad();
  const { hasta = today, desde = shiftDay(hasta, -29), page, programacion = null } = q.data;
  if (desde > hasta || hasta > today || desde < shiftDay(hasta, -89)) return bad();
  const db = env.GESTION_DB;
  if (path === '/operacion/ejecuciones') {
    const { results } = await db
      .prepare(
        `${countedRuns}
      AND (? IS NULL OR r.programacion_id=?) ORDER BY r.fecha DESC,r.salida DESC,r.id LIMIT 26 OFFSET ?`,
      )
      .bind(desde, hasta, programacion, programacion, (page - 1) * 25)
      .all();
    return json({
      items: results
        .slice(0, 25)
        .map(stats)
        .map((row) => ({
          id: row.id,
          fecha: row.fecha,
          nombre: row.name,
          estado: row.estado,
          conductor: 'Equipo de ensayo',
          salida: row.salida,
          llegada: row.llegada,
          pasos: row.delays.length,
          puntos: row.pointCount,
          atrasoMediano: median(row.delays),
          netoKg: row.netoKg,
        })),
      siguiente: results.length > 25,
    });
  }
  const [schedule, { results }, { results: first }, notices] = await Promise.all([
    programs(request, env),
    db.prepare(countedRuns).bind(desde, hasta).all(),
    db
      .prepare(
        'SELECT programacion_id,min(fecha) AS primera FROM recorrido_web GROUP BY programacion_id',
      )
      .all(),
    activeNotices(db, desde, hasta),
  ]);
  if (!schedule)
    return failure(503, 'SCHEDULE_UNAVAILABLE', 'No se pudo consultar la programación.');
  const runs = results.map(stats);
  const firstDate = new Map(first.map((x) => [x.programacion_id, x.primera]));
  return json({
    desde,
    hasta,
    programas: schedule.map((p) => {
      const completed = runs.filter((x) => x.programacion_id === p.id);
      const steps = completed.flatMap((x) => x.delays);
      let scheduled = 0;
      if (firstDate.has(p.id)) {
        for (
          let date = firstDate.get(p.id) > desde ? firstDate.get(p.id) : desde;
          date <= hasta;
          date = shiftDay(date, 1)
        ) {
          if (
            p.dias.includes(weekdayOf(date)) &&
            (!suspended(notices, date, p.id) || completed.some((r) => r.fecha === date))
          )
            scheduled++;
        }
      }
      return {
        id: p.id,
        nombre: p.nombre,
        servicio: p.servicio,
        color: p.color,
        programadas: scheduled,
        ejecutadas: completed.length,
        completadas: completed.filter((x) => x.estado === 'completada').length,
        interrumpidas: completed.filter((x) => x.estado === 'interrumpida').length,
        pasos: steps.length,
        puntuales: steps.filter((value) => Math.abs(value) <= 15).length,
        atrasoMediano: median(steps),
        viajes: completed.reduce((sum, x) => sum + x.viajes, 0),
        kg: completed.reduce((sum, x) => sum + x.netoKg, 0),
      };
    }),
  });
}

export async function serveRoute(request, env, actor, path, test) {
  if (!test) return fixtureBlocked();
  const db = env.GESTION_DB;
  const url = new URL(request.url);
  const today = dateFormat.format(new Date());
  if (request.method === 'GET' && path === '/ruta/dia') {
    const date = url.searchParams.get('fecha') ?? today;
    if (!z.iso.date().safeParse(date).success) return bad();
    const [items, { results }, notices] = await Promise.all([
      programs(request, env, date),
      dateExecutions(db, date),
      activeNotices(db, date),
    ]);
    if (!items)
      return failure(503, 'SCHEDULE_UNAVAILABLE', 'No se pudo consultar la programación.');
    const executions = new Map(results.map((row) => [row.programacion_id, row]));
    return json({
      fecha: date,
      programas: await Promise.all(
        items.map(async (p) => {
          const row = executions.get(p.id);
          if (!row) return { ...p, ejecucion: null };
          // Usar los puntos vigentes al salir, aunque cambie la programación de origen.
          const fixed = JSON.parse(row.programa);
          const events = await readEvents(db, row, fixed);
          return {
            ...fixed,
            ejecucion: {
              id: row.id,
              estado: row.estado,
              conductor: 'Equipo de ensayo',
              motivoInterrupcion: row.motivo,
              eventos: events,
              puedeRegistrar: actor.rol === 'administrador' || row.conductor_id === actor.id,
            },
          };
        }),
      ),
      avisos: notices,
    });
  }
  if (request.method === 'GET' && path === '/operacion/dia') return board(request, env, today);
  if (
    request.method === 'GET' &&
    (path === '/operacion/ejecuciones' || path === '/operacion/cumplimiento')
  )
    return period(request, env, today, path);
  const id = /^\/operacion\/ejecuciones\/([^/]+)$/.exec(path)?.[1];
  if (request.method === 'GET' && id)
    return z.uuid().safeParse(id).success ? detail(db, id) : missing();
  if (request.method !== 'POST') return missing();
  if (actor.rol === 'consulta') return blocked();
  if (path === '/ruta/salida') return startRoute(request, db, env, actor, today);
  const action = /^\/ruta\/ejecuciones\/([^/]+)\/(eventos|interrumpir|reanudar)$/.exec(path);
  return action && z.uuid().safeParse(action[1]).success
    ? addEvent(request, db, actor, action[1], action[2])
    : missing();
}
