import { cp, mkdir } from 'node:fs/promises';
import { previewMapPaths } from './preview-map.mjs';

const source = new URL('../../dist/cloudflare/assets/', import.meta.url);
const target = new URL('../../dist/cloudflare/data-assets/', import.meta.url);
await cp(new URL('ensayo/', source), new URL('ensayo/', target), { recursive: true });
for (const path of previewMapPaths) {
  const file = new URL(`.${path}.json`, target);
  await mkdir(new URL('.', file), { recursive: true });
  await cp(new URL(`.${path}.json`, source), file);
}
