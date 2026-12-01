export const previewMapPaths = new Set([
  '/api/bagua-master/rutas',
  '/api/bagua-master/resumen',
  '/api/bagua-master/alturas/mapa',
  '/api/bagua-master/complemento/mapa',
]);

export async function servePreviewMap(path, request, assets) {
  const url = new URL(request.url);
  url.pathname = `${path}.json`;
  const asset = await assets.fetch(new Request(url, request));
  if (!asset.ok || !asset.headers.get('Content-Type')?.includes('application/json'))
    return Response.json({ error: { code: 'MAP_NOT_LOADED' } }, { status: 503 });
  return asset;
}
