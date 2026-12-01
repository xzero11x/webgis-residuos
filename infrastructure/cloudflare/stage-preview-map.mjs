import { dirname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { previewMapPaths } from './preview-map.mjs';

const target = new URL('../../dist/cloudflare/assets/', import.meta.url);
await Promise.all(
  [...previewMapPaths].map(async (path) => {
    const response = await fetch(`http://127.0.0.1:8080${path}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`No se pudo preparar ${path}: HTTP ${response.status}.`);
    const map = await response.json();
    const file = fileURLToPath(new URL(`.${path}.json`, target));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(map));
  }),
);
