import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [rawEmail, rawAlias, format] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
const alias = rawAlias?.trim().toLowerCase();
if (
  !email ||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  !/^[a-z][a-z0-9-]{2,23}$/.test(alias ?? '') ||
  (format !== undefined && format !== '--numerico')
) {
  throw new Error(
    'Uso: node infrastructure/cloudflare/gestion/simplify-account.mjs correo alias [--numerico]',
  );
}
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const numeric = format === '--numerico';
const code = numeric
  ? String(randomInt(1_000_000_000_000)).padStart(12, '0')
  : Array.from(randomBytes(12), (byte) => alphabet[byte & 31]).join('');
const grouped = code.match(/.{4}/g).join('-');
const hash = createHash('sha256').update(code.toLowerCase()).digest('hex');
const literal = (input) => `'${input.replaceAll("'", "''")}'`;
const root = fileURLToPath(new URL('../../../artifacts/accesos-locales/', import.meta.url));
await mkdir(root, { recursive: true });
const destination = await mkdtemp(join(root, `bagua-${alias}-`));
const table = numeric ? 'acceso_presentacion' : 'acceso_abreviado';
const sql = `INSERT INTO ${table}(cuenta_id,alias,huella)
SELECT id,${literal(alias)},${literal(hash)} FROM cuenta WHERE correo=${literal(email)} AND activa=1
ON CONFLICT(cuenta_id) DO UPDATE SET alias=excluded.alias,huella=excluded.huella;`;
await writeFile(join(destination, 'alias.sql'), sql + '\n', { mode: 0o600 });
await writeFile(join(destination, 'acceso.txt'), `Usuario: ${alias}\nCódigo: ${grouped}\n`, {
  mode: 0o600,
});
console.log(destination);
