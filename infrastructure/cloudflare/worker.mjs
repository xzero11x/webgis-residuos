import { serveManagement } from './gestion/routes.mjs';
import { privateAccess } from './gestion/private-access.mjs';
import { previewMapPaths, servePreviewMap } from './preview-map.mjs';
import { fieldRegister, fieldSnapshot } from './gestion/field.mjs';
import { serveQr } from './gestion/qr.mjs';
import { serveSnapshot } from './snapshots.mjs';
import { schedulesAt, schedulesView } from './gestion/mvp-schedules.mjs';

const tiles = '/api/bagua-master/teselas/bagua-master.pmtiles';
const fonts = '/api/bagua-master/fuentes/';
const glyph = /^(Noto%20Sans%20(?:Regular|Medium|Italic)\/\d{1,5}-\d{1,5}\.pbf|OFL\.txt)$/;

function apiError(status, code) {
  return Response.json({ error: { code } }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function resolveRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

async function serveTiles(request, assets) {
  const headers = new Headers(request.headers);
  const range = headers.get('Range');
  const ifRange = headers.get('If-Range');
  headers.delete('Range');
  headers.delete('If-Range');
  headers.set('Accept-Encoding', 'identity');
  const file = await assets.fetch(new Request(request, { headers }));
  if (!file.ok) return file;
  if (file.headers.get('Content-Type')?.startsWith('text/html')) {
    return apiError(404, 'NOT_FOUND');
  }

  const responseHeaders = new Headers(file.headers);
  responseHeaders.set('Accept-Ranges', 'bytes');
  responseHeaders.set('Content-Type', 'application/vnd.pmtiles');
  if (request.method === 'HEAD' || !range || (ifRange && ifRange !== file.headers.get('ETag'))) {
    return new Response(file.body, { status: file.status, headers: responseHeaders });
  }

  const bytes = await file.arrayBuffer();
  const selected = resolveRange(range, bytes.byteLength);
  responseHeaders.delete('Content-Encoding');
  if (!selected) {
    responseHeaders.set('Content-Range', `bytes */${bytes.byteLength}`);
    responseHeaders.set('Content-Length', '0');
    return new Response(null, { status: 416, headers: responseHeaders });
  }
  const { start, end } = selected;
  responseHeaders.set('Content-Range', `bytes ${start}-${end}/${bytes.byteLength}`);
  responseHeaders.set('Content-Length', String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers: responseHeaders });
}

async function serveRouteMap(database) {
  const { results } = await database
    .prepare(
      `SELECT f.collection, json_group_array(json(f.feature) ORDER BY f.position) AS features
       FROM route_map_release AS r
       JOIN route_map_feature AS f ON f.version = r.version
       WHERE r.id = 1 GROUP BY f.collection`,
    )
    .all();
  if (!results.length) return apiError(503, 'ROUTE_MAP_NOT_LOADED');
  const features = new Map(results.map((row) => [row.collection, row.features]));
  const collections = ['trazos', 'flechas', 'marcadores'].map(
    (name) => `"${name}":{"type":"FeatureCollection","features":${features.get(name) ?? '[]'}}`,
  );
  return new Response(`{${collections.join(',')}}`, {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function dispatch(request, env, actor) {
  const { pathname } = new URL(request.url);
  const data = env.PREVIEW_DATA ?? env.ASSETS;
  if (pathname.startsWith('/ensayo/')) return apiError(404, 'NOT_FOUND');
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
  if (pathname === '/api/gestion' || pathname.startsWith('/api/gestion/')) {
    if (request.method === 'GET' && actor && env.BAGUA_DEPLOYMENT === 'test') {
      if (
        pathname === '/api/gestion/programaciones' ||
        pathname === '/api/gestion/programaciones/proxima'
      )
        return schedulesView(request, env, pathname.endsWith('/proxima') ? 'next' : 'management');
      if (pathname === '/api/gestion/campo') {
        const query = new URL(request.url).searchParams;
        const servicio = query.get('servicio');
        if (servicio !== 'organicos' && servicio !== 'reciclables')
          return apiError(400, 'INVALID_SERVICE');
        if (query.get('vista') === 'padron') return fieldRegister(env.GESTION_DB, servicio);
        return fieldSnapshot(
          await serveSnapshot(request, data, `campo-${servicio}`),
          env.GESTION_DB,
        );
      }
    }
    return serveManagement(request, env, actor);
  }
  if (pathname === tiles || pathname.startsWith(fonts)) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (pathname === tiles) return serveTiles(request, env.ASSETS);
    if (!glyph.test(pathname.slice(fonts.length))) return apiError(404, 'NOT_FOUND');
    const file = await env.ASSETS.fetch(request);
    if (file.headers.get('Content-Type')?.startsWith('text/html')) {
      return apiError(404, 'NOT_FOUND');
    }
    return file;
  }
  if (pathname === '/api/bagua-master/rutas/mapa') {
    if (request.method !== 'GET') {
      return new Response(null, { status: 405, headers: { Allow: 'GET' } });
    }
    return serveRouteMap(env.MAP_DB);
  }
  if (actor && request.method === 'GET' && pathname.startsWith('/api/bagua-master/qr/')) {
    const test =
      env.BAGUA_DEPLOYMENT === 'test' &&
      !!(await env.GESTION_DB.prepare("SELECT 1 FROM configuracion WHERE entorno='test'").first());
    const qr = await serveQr(request, env, actor, test);
    if (qr) return qr;
  }
  if (request.method === 'GET' && previewMapPaths.has(pathname)) {
    return servePreviewMap(pathname, request, data);
  }
  if (actor && request.method === 'GET' && env.BAGUA_DEPLOYMENT === 'test') {
    if (pathname === '/api/bagua-master/servicio/programacion')
      return schedulesView(request, env, 'map');
    if (pathname === '/api/bagua-master/servicio/consulta') {
      const q = new URL(request.url).searchParams;
      if (!q.has('lon') || !q.has('lat')) return apiError(400, 'INVALID_POINT');
      const servicios = await schedulesAt(request, env, [
        Number(q.get('lon')),
        Number(q.get('lat')),
      ]);
      return servicios ? Response.json({ servicios }) : apiError(400, 'INVALID_POINT');
    }
  }
  return apiError(503, 'API_NOT_CONFIGURED');
}

export default {
  async fetch(request, env) {
    if (env.BAGUA_AUTH !== 'private-code') {
      const { hostname } = new URL(request.url);
      if (['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return dispatch(request, env);
      return apiError(503, 'PRIVATE_ACCESS_REQUIRED');
    }
    const limiter = env.BAGUA_DEPLOYMENT === 'test' ? env.LOGIN_RATE_LIMIT : undefined;
    const { actor, response } = await privateAccess(request, env.GESTION_DB, limiter);
    if (response) {
      if (env.BAGUA_RELEASE && env.BAGUA_DEPLOYMENT === 'test') {
        response.headers.set('X-Bagua-Release', env.BAGUA_RELEASE);
      }
      return response;
    }
    const served = await dispatch(request, env, actor);
    const headers = new Headers(served.headers);
    headers.set('Cache-Control', 'private, no-store');
    return new Response(served.body, { status: served.status, headers });
  },
};
