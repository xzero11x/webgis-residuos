import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [rawEmail, rawName, role] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
const name = rawName?.trim();
if (
  !email ||
  email.length > 254 ||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  !name ||
  name.length > 120 ||
  /[\r\n]/.test(name) ||
  !['consulta', 'registro', 'administrador'].includes(role)
) {
  throw new Error(
    'Uso: node infrastructure/cloudflare/gestion/provision-account.mjs correo nombre rol',
  );
}
const credential = randomBytes(32).toString('hex');
const hash = createHash('sha256').update(credential).digest('hex');
const literal = (input) => `'${input.replaceAll("'", "''")}'`;
const root = fileURLToPath(new URL('../../../artifacts/accesos-locales/', import.meta.url));
await mkdir(root, { recursive: true });
const destination = await mkdtemp(join(root, 'bagua-cloudflare-'));
const sql = `INSERT INTO cuenta(id,correo,nombre,rol)
VALUES (${literal(randomUUID())},${literal(email)},${literal(name)},${literal(role)})
ON CONFLICT(correo) DO UPDATE SET nombre=excluded.nombre,rol=excluded.rol,activa=1;
INSERT INTO clave_acceso(cuenta_id,huella)
SELECT id,${literal(hash)} FROM cuenta WHERE correo=${literal(email)}
ON CONFLICT(cuenta_id) DO UPDATE SET huella=excluded.huella;`;
await writeFile(join(destination, 'cuenta.sql'), sql + '\n', { mode: 0o600 });
await writeFile(
  join(destination, 'codigo.txt'),
  `Correo: ${email}\nCódigo de acceso: ${credential}\n`,
  {
    mode: 0o600,
  },
);
console.log(`Cuenta preparada en ${destination}`);
