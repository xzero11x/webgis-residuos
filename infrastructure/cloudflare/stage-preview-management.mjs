import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { previewResults } from './gestion/preview-results.mjs';
import { stageField } from './gestion/preview-field.mjs';

const ready = await fetch('http://127.0.0.1:8080/api/gestion/entorno', {
  signal: AbortSignal.timeout(5000),
});
if (!ready.ok || !(await ready.json()).fixturesPermitidos)
  throw new Error('La muestra de expedientes requiere un destino local de pruebas.');

const query = await readFile(new URL('./gestion/export-muestra.sql', import.meta.url), 'utf8');
const result = spawnSync(
  'docker',
  [
    'compose',
    'exec',
    '-T',
    'database',
    'sh',
    '-c',
    'exec psql -XAtq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"',
    'psql',
    query,
  ],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
);
if (result.error || result.status !== 0)
  throw new Error('No se pudo leer la simulación de PostgreSQL en Docker.');
const payload = JSON.parse(result.stdout);
if (!payload.predios.length || !payload.servicios.length)
  throw new Error('La base local no contiene los expedientes y los servicios de la simulación.');

const literal = (value) => {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return Number(value);
  return `'${String(value).replaceAll("'", "''")}'`;
};
const values = (fields) => fields.map(literal).join(',');
const responsible = `FROM cuenta WHERE correo='presentacion@bagua.example' AND activa=1 AND rol='administrador'
  AND EXISTS (SELECT 1 FROM configuracion WHERE entorno='test')`;
const version = createHash('sha256')
  .update('muestra-v2\n')
  .update(JSON.stringify(payload))
  .digest('hex');
const testTarget = "EXISTS (SELECT 1 FROM configuracion WHERE entorno='test')";
const inserts = payload.servicios.map(
  ({ id, codigo, nombre, activo }) =>
    `INSERT INTO catalogo(id,tipo,codigo,nombre,activo,responsable_id)
   SELECT ${values([id, 'servicio', codigo, nombre, activo])},id ${responsible}
   ON CONFLICT DO NOTHING;`,
);
// Preservar cada identidad por ID aunque el generador numere de nuevo la muestra.
// Liberar primero los códigos reclamados solo cuando el otro predio fue importado y no se editó.
for (const { id, codigo } of payload.predios) {
  inserts.push(`UPDATE predio SET codigo='BG-ENSAYO-' || id,
      busqueda='bg-ensayo-' || id || char(10) || busqueda
    WHERE codigo=${literal(codigo)} AND id<>${literal(id)} AND version=1 AND ${testTarget}
      AND EXISTS (SELECT 1 FROM muestra_predio m WHERE m.predio_id=predio.id);`);
}
for (const p of payload.predios) {
  const busqueda = [p.codigo, p.direccion, p.sector]
    .join('\n')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  const ubicacion = p.ubicacion ? JSON.stringify(p.ubicacion) : null;
  const evidencia = ubicacion
    ? 'Ubicación del expediente sintético de la simulación de Bagua.'
    : '';
  const row = [
    p.direccion,
    p.sector,
    p.uso,
    busqueda,
    ubicacion,
    p.estado_ubicacion,
    evidencia,
    p.archivado,
  ];
  const datos = JSON.stringify(p.datos);
  if (Buffer.byteLength(datos) > 70_000)
    throw new Error(`La ficha sintética ${p.codigo} excede el límite de exportación.`);
  inserts.push(
    `UPDATE predio SET codigo=${literal(p.codigo)},busqueda=${literal(busqueda)}
     WHERE id=${literal(p.id)} AND codigo<>${literal(p.codigo)} AND version=1 AND ${testTarget}
       AND EXISTS (SELECT 1 FROM muestra_predio m WHERE m.predio_id=predio.id)
       AND NOT EXISTS (SELECT 1 FROM predio p WHERE p.codigo=${literal(p.codigo)});`,
    `INSERT INTO predio(id,codigo,direccion,sector,uso,busqueda,ubicacion,estado_ubicacion,evidencia_ubicacion,archivado,responsable_id)
     SELECT ${literal(p.id)},CASE WHEN EXISTS (SELECT 1 FROM predio WHERE codigo=${literal(p.codigo)})
       THEN ${literal(`BG-ENSAYO-${p.id}`)} ELSE ${literal(p.codigo)} END,${values(row)},id ${responsible}
       ON CONFLICT DO NOTHING;`,
    `INSERT INTO muestra_predio(predio_id,datos,version_fuente)
     SELECT id,${literal(datos)},${literal(version)} FROM predio WHERE id=${literal(p.id)} AND ${testTarget}
     ON CONFLICT(predio_id) DO UPDATE SET datos=excluded.datos,version_fuente=excluded.version_fuente
     WHERE datos<>excluded.datos OR version_fuente<>excluded.version_fuente;`,
  );
}
inserts.push(`INSERT INTO muestra_revision(id,version) SELECT 1,${literal(version)} WHERE EXISTS
  (SELECT 1 FROM cuenta WHERE correo='presentacion@bagua.example' AND activa=1 AND rol='administrador')
  AND ${testTarget} AND (SELECT count(*) FROM muestra_predio WHERE version_fuente=${literal(version)})=${payload.predios.length}
  ON CONFLICT(id) DO UPDATE SET version=excluded.version;`);
const output = new URL('../../dist/cloudflare/', import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL('muestra-gestion.sql', output), `${inserts.join('\n')}\n`);
await writeFile(new URL('muestra-gestion.version', output), `${version}\n`);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const snapshots = new URL('assets/ensayo/', output);
await mkdir(snapshots, { recursive: true });
await writeFile(
  new URL('resultados.json', snapshots),
  JSON.stringify(previewResults(payload, today)),
);
await stageField(snapshots, payload, today);
console.log(
  `Muestra de gestión: ${payload.predios.length} expedientes y ${payload.servicios.length} servicios preparados.`,
);
