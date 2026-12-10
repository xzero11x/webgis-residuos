export const territoryPath = '/bagua-master/territorio';

export function territoryHref(values: Record<string, string>, current?: URLSearchParams) {
  const next = new URLSearchParams();
  for (const key of ['composicion', 'vista', 'explorar']) {
    const value = current?.get(key);
    if (value) next.set(key, value);
  }
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next.size ? `${territoryPath}?${next}` : territoryPath;
}

export function recordSheetHref(params: URLSearchParams, id: string) {
  const query = new URLSearchParams(params);
  query.delete('ficha_persona');
  query.delete('unidad');
  query.set('ficha_predio', id);
  return `?${query}`;
}
