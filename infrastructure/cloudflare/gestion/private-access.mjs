import { failure, readBody } from './http.mjs';

const loginPath = '/ingresar';
const stickerPath = /^\/bagua-master\/q\/[a-zA-Z0-9-]{8,9}$/;
const stickerReturn = (path) => (stickerPath.test(path ?? '') ? path : '');
const cookieName = '__Host-bagua';
const hex = /^[a-f0-9]{64}$/;
const shortCode = /^[a-hj-np-z2-9]{12}$/;
const numericCode = /^\d{12}$/;
const maxAge = 8 * 3600;
const encoder = new TextEncoder();

const toHex = (bytes) => [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
const digest = async (value) =>
  toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
const sessionCookie = (value, age) =>
  `${cookieName}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`;

function readCookie(request) {
  const session = request.headers
    .get('Cookie')
    ?.split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  return hex.test(session ?? '') ? session : null;
}

function loginPage(message, status = 200, destination = '') {
  return new Response(
    `<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso · BAGUA MASTER</title>
<style>
body{font:16px system-ui,sans-serif;background:#f4f6fa;color:#14243b;margin:0;padding:8vh 1.25rem}
main{background:white;border:1px solid #d8e1ed;border-radius:16px;max-width:28rem;margin:auto;padding:clamp(1.25rem,5vw,2.5rem)}
label,input,button{display:block}label{font-weight:600;margin:1rem 0 .35rem}
input,button{box-sizing:border-box;font:inherit;border-radius:8px;padding:.65rem;width:100%}
input{border:1px solid #a6b7ca}button{margin-top:1.25rem;background:#174a81;color:white;border:0}
[role=alert]{color:#9b2027}
</style>
<main><h1>BAGUA MASTER</h1><p>Ingresa con tu usuario y tu código de acceso.</p>
${message ? `<p role="alert">${message}</p>` : ''}
<form method="post" action="/ingresar">
${destination ? `<input type="hidden" name="destino" value="${destination}">` : ''}
<label for="usuario">Usuario</label><input id="usuario" name="usuario" required autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254">
<label for="clave">Código de acceso</label><input id="clave" name="clave" type="password" required autocomplete="current-password" maxlength="64">
<button type="submit">Ingresar</button></form></main></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        'Referrer-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

function redirect(path, cookie) {
  const headers = new Headers({ Location: path, 'Cache-Control': 'no-store' });
  if (cookie) headers.set('Set-Cookie', cookie);
  return new Response(null, { status: 303, headers });
}

async function login(request, database, origin, limiter) {
  if (
    request.headers.get('Origin') !== origin ||
    request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded'
  )
    return loginPage('Solicitud no permitida.', 403);
  const body = await readBody(request, 2048);
  if (body === null) return loginPage('Revisa los datos de acceso.', 400);
  const input = new URLSearchParams(body);
  const destination = stickerReturn(input.get('destino'));
  const user = (input.get('usuario') ?? input.get('correo'))?.trim().toLowerCase();
  const pass = input.get('clave')?.trim().toLowerCase();
  const compact = pass?.replace(/[-\s]/g, '');
  const invalid = () => loginPage('Usuario o código de acceso incorrectos.', 401, destination);
  const numeric = numericCode.test(compact ?? '');
  if (
    !user ||
    user.length > 254 ||
    (!hex.test(pass ?? '') && !shortCode.test(compact ?? '') && !numeric)
  )
    return invalid();
  let allowNumeric = false;
  if (numeric && limiter) {
    const key = request.headers.get('CF-Connecting-IP') ?? 'sin-ip';
    if (!(await limiter.limit({ key })).success)
      return loginPage(
        'Demasiados intentos. Espera un minuto y vuelve a probar.',
        429,
        destination,
      );
    allowNumeric = true;
  }

  const session = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const [hash, password] = await Promise.all([digest(session), digest(compact)]);
  const expires = Math.floor(Date.now() / 1000) + maxAge;
  const [insert] = await database.batch([
    database
      .prepare(
        `INSERT INTO sesion_privada(huella, cuenta_id, vence)
      SELECT ?, c.id, ? FROM cuenta c JOIN clave_acceso a ON a.cuenta_id=c.id
      LEFT JOIN acceso_abreviado b ON b.cuenta_id=c.id
      LEFT JOIN acceso_presentacion p ON p.cuenta_id=c.id
      WHERE c.activa=1 AND ((c.correo=? AND a.huella=?) OR (b.alias=? AND b.huella=?)
        OR (?=1 AND p.alias=? AND p.huella=?))
      RETURNING vence`,
      )
      .bind(hash, expires, user, password, user, password, Number(allowNumeric), user, password),
    database.prepare('DELETE FROM sesion_privada WHERE vence <= unixepoch() AND changes() > 0'),
  ]);
  if (!insert.results.length) return invalid();
  return redirect(destination || '/bagua-master', sessionCookie(session, maxAge));
}

export async function privateAccess(request, database, limiter) {
  const url = new URL(request.url);
  if (url.pathname === loginPath) {
    if (request.method === 'GET')
      return {
        response: loginPage(undefined, 200, stickerReturn(url.searchParams.get('destino'))),
      };
    if (request.method === 'POST')
      return { response: await login(request, database, url.origin, limiter) };
    return { response: new Response(null, { status: 405, headers: { Allow: 'GET, POST' } }) };
  }
  const raw = readCookie(request);
  const hash = raw ? await digest(raw) : null;
  const actor =
    hash &&
    (await database
      .prepare(
        `SELECT c.id, c.nombre, coalesce(p.alias, a.alias, c.correo) AS usuario, c.rol FROM sesion_privada s
      JOIN cuenta c ON c.id=s.cuenta_id LEFT JOIN acceso_abreviado a ON a.cuenta_id=c.id
      LEFT JOIN acceso_presentacion p ON p.cuenta_id=c.id
      WHERE s.huella=? AND s.vence>unixepoch() AND c.activa=1`,
      )
      .bind(hash)
      .first());
  if (!actor) {
    if (url.pathname === '/api' || url.pathname.startsWith('/api/'))
      return { response: failure(401, 'UNAUTHENTICATED', 'Ingresa con tu cuenta autorizada.') };
    const destination = stickerReturn(url.pathname);
    return {
      response: redirect(
        destination ? `${loginPath}?${new URLSearchParams({ destino: destination })}` : loginPath,
      ),
    };
  }
  if (url.pathname === '/api/gestion/salir' && request.method === 'POST') {
    if (
      request.headers.get('Origin') !== url.origin ||
      request.headers.get('X-Bagua-Request') !== '1'
    )
      return { response: failure(403, 'INVALID_ORIGIN', 'Solicitud no permitida.') };
    await database.prepare('DELETE FROM sesion_privada WHERE huella=?').bind(hash).run();
    return {
      response: new Response(null, {
        status: 204,
        headers: {
          'Set-Cookie': sessionCookie('', 0),
          'Cache-Control': 'no-store',
        },
      }),
    };
  }
  return { actor };
}
