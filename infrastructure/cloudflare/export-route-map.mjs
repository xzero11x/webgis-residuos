import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

const response = await fetch('http://127.0.0.1:8080/api/bagua-master/rutas/mapa', {
  signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`El mapa documental local devolvió HTTP ${response.status}.`);
const routeMap = await response.json();
const fieldSets = {
  trazos: ['ruta', 'estado', 'color'],
  flechas: ['id', 'ruta', 'rumbo'],
  marcadores: ['id', 'ruta', 'tipo', 'nombre'],
};

const features = Object.entries(fieldSets).flatMap(([collection, fields]) => {
  const source = routeMap[collection];
  if (source?.type !== 'FeatureCollection' || !Array.isArray(source.features)) {
    throw new Error(`Colección cartográfica inválida: ${collection}.`);
  }
  if (collection === 'trazos' && !source.features.length) {
    throw new Error('El origen no tiene rutas documentales cargadas.');
  }
  return source.features.map(({ type, geometry, properties }, position) => {
    if (type !== 'Feature' || !Array.isArray(geometry?.coordinates)) {
      throw new Error(`Geometría inválida en ${collection}, posición ${position}.`);
    }
    const feature = {
      type,
      geometry: { type: geometry.type, coordinates: geometry.coordinates },
      properties: Object.fromEntries(fields.map((name) => [name, properties[name]])),
    };
    return { collection, position, feature };
  });
});

const version = createHash('sha256').update(JSON.stringify(features)).digest('hex');
const inserts = features.flatMap(({ collection, position, feature }) => {
  const json = JSON.stringify(feature).replaceAll("'", "''");
  const key = `'${version}', '${collection}', ${position}`;
  if (Buffer.byteLength(json) <= 80_000) {
    return [`INSERT INTO route_map_feature VALUES (${key}, '${json}') ON CONFLICT DO NOTHING;`];
  }

  // D1 admite filas mayores que sus sentencias SQL. Cargar el JSON por bloques y unirlo allí.
  const fragments = JSON.stringify(feature).match(/[\s\S]{1,16000}/gu);
  const statements = fragments.map(
    (fragment, part) =>
      `INSERT INTO route_map_import_part VALUES (${key}, ${part}, '${fragment.replaceAll("'", "''")}') ON CONFLICT DO NOTHING;`,
  );
  statements.push(
    `INSERT INTO route_map_feature SELECT ${key}, group_concat(fragment, '' ORDER BY part) FROM route_map_import_part WHERE (version, collection, position) = (${key}) ON CONFLICT DO NOTHING;`,
  );
  return statements;
});
// Activar la versión después de cargar todas las filas, incluidos los reintentos.
inserts.push(
  `INSERT INTO route_map_release VALUES (1, '${version}') ON CONFLICT (id) DO UPDATE SET version = excluded.version;`,
);
const directory = new URL('../../dist/cloudflare/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL('route-map.sql', directory), inserts.join('\n') + '\n');
await writeFile(new URL('route-map.version', directory), `${version}\n`);
console.log(`Mapa documental: ${features.length} elementos preparados para D1.`);
