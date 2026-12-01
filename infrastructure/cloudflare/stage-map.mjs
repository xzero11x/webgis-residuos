import { copyFile, mkdir, readdir, stat } from 'node:fs/promises';

const source = new URL('../../data/bagua-master/', import.meta.url);
const target = new URL('../../dist/cloudflare/assets/api/bagua-master/', import.meta.url);
const fonts = ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic'];
const tile = 'teselas/bagua-master.pmtiles';
const staticAssetLimit = 25 * 1024 * 1024;

const tileInfo = await stat(new URL(tile, source));
if (tileInfo.size === 0 || tileInfo.size > staticAssetLimit) {
  throw new Error('El archivo PMTiles debe tener contenido y pesar como máximo 25 MiB.');
}

await mkdir(new URL('teselas/', target), { recursive: true });
await copyFile(new URL(tile, source), new URL(tile, target));
for (const font of fonts) {
  const from = new URL(`estilo/fuentes/${font}/`, source);
  const to = new URL(`fuentes/${font}/`, target);
  const glyphs = (await readdir(from, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && /^\d{1,5}-\d{1,5}\.pbf$/.test(entry.name),
  );
  if (!glyphs.length) throw new Error(`Faltan glifos para ${font}.`);
  await mkdir(to, { recursive: true });
  await Promise.all(glyphs.map(({ name }) => copyFile(new URL(name, from), new URL(name, to))));
}
await copyFile(new URL('estilo/fuentes/OFL.txt', source), new URL('fuentes/OFL.txt', target));
