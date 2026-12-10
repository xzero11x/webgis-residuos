import { z } from 'zod';
import { serveSnapshot } from '../snapshots.mjs';
import { activeNotices, matchesNotice, offset, suspended } from './notices.mjs';
import { failure, json } from './http.mjs';

export const limaDate = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());

const nextDay = (date) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;

export async function schedules(request, env) {
  const data = env.PREVIEW_DATA ?? env.ASSETS;
  if (!data) return null;
  const response = await serveSnapshot(request, data, 'operacion/programaciones');
  if (!response.ok) return null;
  const { items } = await response.json();
  return Array.isArray(items) ? items : null;
}

export async function schedulesView(request, env, view) {
  const query = new URL(request.url).searchParams;
  const today = limaDate();
  const date = query.get('fecha') ?? today;
  if (!z.iso.date().safeParse(date).success)
    return failure(400, 'INVALID_DATE', 'Elige una fecha válida.');
  const items = await schedules(request, env);
  if (!items) return failure(503, 'SCHEDULE_UNAVAILABLE', 'No se pudo consultar la programación.');
  if (view === 'map') return json({ programaciones: items });
  if (view === 'next') {
    const service = query.get('servicio');
    if (!['organicos', 'reciclables'].includes(service))
      return failure(400, 'INVALID_SERVICE', 'Elige un servicio selectivo.');
    const notices = await activeNotices(env.GESTION_DB, today, offset(today, 14));
    for (let i = 0; i <= 14; i++) {
      const fecha = offset(today, i);
      const found = items
        .filter(
          (p) =>
            p.servicio === service &&
            p.dias.includes(nextDay(fecha)) &&
            !suspended(notices, fecha, p.id),
        )
        .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio))[0];
      if (found) return json({ jornada: { ...found, fecha } });
    }
    return json({ jornada: null });
  }
  const notices = await activeNotices(env.GESTION_DB, date, date);
  return json({
    items: items.map((p) => ({
      ...p,
      cambios: p.cambios ?? [],
      suspendida: suspended(notices, date, p.id),
    })),
  });
}

function nearbyLines(point, from, to) {
  const cos = Math.cos((point[1] * Math.PI) / 180);
  const ax = (from[0] - point[0]) * cos;
  const ay = from[1] - point[1];
  const bx = (to[0] - from[0]) * cos;
  const by = to[1] - from[1];
  const frac = Math.max(0, Math.min(1, -(ax * bx + ay * by) / (bx * bx + by * by || 1)));
  return Math.hypot(ax + frac * bx, ay + frac * by) * 111320;
}

export async function schedulesAt(request, env, point) {
  if (
    point.length !== 2 ||
    !point.every(Number.isFinite) ||
    Math.abs(point[0]) > 180 ||
    Math.abs(point[1]) > 90
  )
    return null;
  const date = limaDate();
  const [items, geometry, notices] = await Promise.all([
    schedules(request, env),
    env.MAP_DB.prepare(
      `SELECT f.feature FROM route_map_feature f JOIN route_map_release r ON r.id=1 AND r.version=f.version
       WHERE f.collection='trazos'`,
    ).all(),
    activeNotices(env.GESTION_DB, date),
  ]);
  if (!items) return null;
  const distances = new Map();
  for (const { feature } of geometry.results) {
    const { geometry: geom, properties } = JSON.parse(feature);
    const lines =
      geom.type === 'MultiLineString'
        ? geom.coordinates
        : geom.type === 'LineString'
          ? [geom.coordinates]
          : [];
    let distance = distances.get(properties.ruta) ?? Infinity;
    for (const line of lines)
      for (let i = 1; i < line.length; i++)
        distance = Math.min(distance, nearbyLines(point, line[i - 1], line[i]));
    if (distance <= 80) distances.set(properties.ruta, distance);
  }
  return items
    .filter((p) => distances.has(p.ruta))
    .map((p) => ({
      ...p,
      distanciaM: distances.get(p.ruta),
      horaEstimada: null,
      avisos: notices.filter((notice) => matchesNotice(notice, p.id)),
    }));
}
