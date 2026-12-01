import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

const root = new URL('../../', import.meta.url);
const output = new URL('dist/cloudflare/', root);
const configPath = 'wrangler.json';
const dataConfig = 'infrastructure/cloudflare/wrangler.data.jsonc';
const worker = 'bagua-master-presentacion';
const site = `https://${worker}.wa-salazar-alva.workers.dev`;
const databases = { MAP_DB: `${worker}-mapa`, GESTION_DB: `${worker}-gestion` };
const release = process.env.WORKERS_CI_COMMIT_SHA ?? randomUUID();

function run(args, capture = false) {
  const child = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`Falló ${args.slice(1).join(' ')}.`);
  return child.stdout;
}

function wrangler(args, capture = false, config = configPath) {
  return run(
    [
      process.env.npm_execpath,
      'exec',
      '--yes',
      '--package=wrangler@4.170.0',
      '--',
      'wrangler',
      ...args,
      '--config',
      config,
    ],
    capture,
  );
}

async function verifyRelease() {
  const attempts = 18;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const request = (path) =>
      fetch(`${site}${path}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
    const [page, api] = await Promise.all([
      request('/bagua-master'),
      request('/api/gestion/sesion'),
    ]);
    if (
      page?.status === 303 &&
      page.headers.get('Location') === '/ingresar' &&
      page.headers.get('X-Bagua-Release') === release &&
      api?.status === 401 &&
      api.headers.get('X-Bagua-Release') === release
    ) {
      return;
    }
    if (attempt < attempts - 1) await setTimeout(3000);
  }
  throw new Error(
    'Cloudflare aceptó el despliegue, pero el enlace aún no confirma la versión y su acceso privado.',
  );
}

async function publish() {
  const args = process.argv.slice(2);
  const dryRun = args.length === 1 && args[0] === '--dry-run';
  const gitBuild = args.length === 1 && args[0] === '--git';
  if (!process.env.npm_execpath || (args.length && !dryRun && !gitBuild)) {
    throw new Error('Usa npm run publicar:web, -- --dry-run o -- --git.');
  }

  const config = JSON.parse(
    await readFile(new URL(configPath, root), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') throw new Error(`Falta la configuración local ${configPath}.`);
      throw error;
    }),
  );
  if (
    config.name !== worker ||
    config.vars?.BAGUA_DEPLOYMENT !== 'test' ||
    config.vars?.BAGUA_AUTH !== 'private-code' ||
    config.workers_dev !== true ||
    config.preview_urls !== false ||
    config.assets?.run_worker_first !== true ||
    !config.ratelimits?.some(({ name }) => name === 'LOGIN_RATE_LIMIT') ||
    !Object.entries(databases).every(([binding, database_name]) =>
      config.d1_databases?.some(
        (db) => db.binding === binding && db.database_name === database_name,
      ),
    )
  ) {
    throw new Error(
      'La configuración no corresponde a la presentación privada de pruebas de BAGUA MASTER.',
    );
  }

  const deploy = ['deploy', '--var', `BAGUA_RELEASE:${release}`];
  if (gitBuild) {
    for (const binding of Object.keys(databases)) {
      wrangler(['d1', 'migrations', 'apply', binding, '--remote', '--force']);
    }
    wrangler(deploy);
    await verifyRelease();
    return;
  }
  const ready = await fetch('http://127.0.0.1:8080/api/ready', {
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!ready?.ok)
    throw new Error('Enciende Docker con npm run infra:up y vuelve a ejecutar el comando.');

  run([process.env.npm_execpath, 'run', 'build:cloudflare:preview']);
  run(['infrastructure/cloudflare/export-route-map.mjs']);
  run(['infrastructure/cloudflare/stage-preview-management.mjs']);
  run(['infrastructure/cloudflare/stage-data-worker.mjs']);
  if (dryRun) {
    wrangler(['deploy', '--dry-run'], false, dataConfig);
    wrangler([...deploy, '--dry-run']);
    console.log('Paquete verificado sin publicar.');
    return;
  }

  for (const binding of Object.keys(databases)) {
    wrangler(['d1', 'migrations', 'apply', binding, '--remote', '--force']);
  }
  for (const [binding, revisionTable, file] of [
    ['MAP_DB', 'route_map_release', 'route-map'],
    ['GESTION_DB', 'muestra_revision', 'muestra-gestion'],
  ]) {
    const version = (await readFile(new URL(`${file}.version`, output), 'utf8')).trim();
    const args = ['d1', 'execute', binding, '--remote'];
    const [result] = JSON.parse(
      wrangler(
        [...args, '--command', `SELECT version FROM ${revisionTable} WHERE id=1`, '--json'],
        true,
      ),
    );
    if (!result?.success) throw new Error(`No se pudo leer la versión de ${binding}.`);
    if (result.results[0]?.version !== version) {
      wrangler([...args, '--file', `dist/cloudflare/${file}.sql`, '--yes']);
      if (file === 'muestra-gestion') {
        const [installed] = JSON.parse(
          wrangler(
            [...args, '--command', 'SELECT version FROM muestra_revision WHERE id=1', '--json'],
            true,
          ),
        );
        if (installed?.results?.[0]?.version !== version)
          throw new Error('La base de la presentación no autorizó la carga de la muestra.');
      }
    }
  }
  wrangler(['deploy'], false, dataConfig);
  wrangler(deploy);
  await verifyRelease();
  console.log(`Nueva versión verificada en ${site}/bagua-master`);
}

try {
  await publish();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
