export function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const failure = (status, code, message) => json({ error: { code, message } }, status);
export const unavailable = () =>
  failure(503, 'API_NOT_CONFIGURED', 'Función pendiente en Cloudflare.');
export const fixtureBlocked = () =>
  failure(403, 'FIXTURE_TARGET_BLOCKED', 'La escritura requiere un destino de prueba.');
export const testGuard = "EXISTS(SELECT 1 FROM configuracion WHERE entorno = 'test')";

export async function readBody(request, limit) {
  try {
    const reader = request.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let received = 0;
    let body = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > limit) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
    return body + decoder.decode();
  } catch {
    return null;
  }
}

export async function readInput(request, limit = 4096) {
  const body = await readBody(request, limit);
  if (body === null) return null;
  try {
    const input = JSON.parse(body);
    return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
  } catch {
    return null;
  }
}
