export async function serveSnapshot(request, assets, fileName) {
  const url = new URL(request.url);
  url.pathname = `/ensayo/${fileName}.json`;
  url.search = '';
  const file = await assets.fetch(new Request(url, request));
  return file.ok && file.headers.get('Content-Type')?.includes('application/json')
    ? file
    : Response.json({ error: { code: 'NO_SNAPSHOT' } }, { status: 404 });
}
