import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../worker.mjs';
import { previewResults } from './preview-results.mjs';

const migration = readFileSync(
  new URL('./migrations/0001_access_catalogos.sql', import.meta.url),
  'utf8',
);
const prediosMigration = readFileSync(
  new URL('./migrations/0002_predios.sql', import.meta.url),
  'utf8',
);
const sessionMigration = readFileSync(
  new URL('./migrations/0003_acceso_privado.sql', import.meta.url),
  'utf8',
);
const aliasMigration = readFileSync(
  new URL('./migrations/0004_acceso_abreviado.sql', import.meta.url),
  'utf8',
);
const presentationMigration = readFileSync(
  new URL('./migrations/0005_acceso_presentacion.sql', import.meta.url),
  'utf8',
);
const sampleMigration = readFileSync(
  new URL('./migrations/0006_muestra_operativa.sql', import.meta.url),
  'utf8',
);
const versionMigration = readFileSync(
  new URL('./migrations/0007_version_muestra.sql', import.meta.url),
  'utf8',
);
const origin = 'https://bagua.example.test';

function setup(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(migration);
  sqlite.exec(prediosMigration);
  sqlite.exec(sessionMigration);
  sqlite.exec(aliasMigration);
  sqlite.exec(presentationMigration);
  sqlite.exec(sampleMigration);
  sqlite.exec(versionMigration);
  sqlite.exec(readFileSync(new URL('./migrations/0008_visita_web.sql', import.meta.url), 'utf8'));
  sqlite.exec(`
    INSERT INTO cuenta (id, correo, nombre, rol) VALUES
      ('a', 'admin@example.test', 'Cuenta de prueba', 'administrador'),
      ('l', 'lector@example.test', 'Solo consulta', 'consulta');
    INSERT INTO configuracion VALUES ('test');
  `);
  const code = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(code).digest('hex');
  const insertKey = sqlite.prepare('INSERT INTO clave_acceso VALUES (?,?)');
  for (const id of ['a', 'l']) insertKey.run(id, hash);
  const env = {
    BAGUA_AUTH: 'private-code',
    BAGUA_DEPLOYMENT: 'test',
    GESTION_DB: {
      prepare(sql) {
        const statement = sqlite.prepare(sql);
        function bind(...params) {
          return {
            bind,
            first: async () => statement.get(...params),
            all: async () => ({ results: statement.all(...params) }),
            run: async () => statement.run(...params),
          };
        }
        return bind();
      },
      batch: (statements) => Promise.all(statements.map((statement) => statement.all())),
    },
  };
  const run = (path, init) => worker.fetch(new Request(`${origin}${path}`, init), env);
  function login(email, pass = code) {
    return run('/ingresar', {
      method: 'POST',
      headers: { Origin: origin },
      body: new URLSearchParams({ correo: email, clave: pass }),
    });
  }
  async function signin(email) {
    const response = await login(email);
    assert.equal(response.status, 303);
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  function send(path, { token, method = 'GET', body, site = origin } = {}) {
    const headers = new Headers();
    if (token) headers.set('Cookie', token);
    if (body) {
      headers.set('Content-Type', 'application/json');
      headers.set('X-Bagua-Request', '1');
      headers.set('Origin', site);
    }
    return run(`/api/gestion${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  return { sqlite, env, send, signin, login, run };
}

test('el acceso privado protege activos y API y revoca las sesiones', async (t) => {
  const { send, sqlite, env, login, signin, run } = setup(t);
  env.BAGUA_RELEASE = 'version-de-prueba';
  const page = await run('/bagua-master');
  assert.equal(page.status, 303);
  assert.equal(page.headers.get('Location'), '/ingresar');
  assert.equal(page.headers.get('X-Bagua-Release'), env.BAGUA_RELEASE);
  const api = await send('/sesion');
  assert.equal(api.status, 401);
  assert.equal(api.headers.get('X-Bagua-Release'), env.BAGUA_RELEASE);
  assert.equal((await run('/assets/privado.js')).headers.get('Location'), '/ingresar');
  assert.equal((await login('no-existe@example.test')).status, 401);
  assert.equal((await login('admin@example.test', '0'.repeat(64))).status, 401);
  const admin = await signin('Admin@Example.Test');
  assert.notEqual(
    admin.split('=')[1],
    sqlite.prepare('SELECT huella FROM sesion_privada').get().huella,
  );
  const valid = await send('/sesion', { token: admin });
  assert.match(valid.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(await valid.json(), {
    id: 'a',
    nombre: 'Cuenta de prueba',
    usuario: 'admin@example.test',
    rol: 'administrador',
  });
  assert.equal((await send('/salir', { token: admin, method: 'POST', body: {} })).status, 204);
  assert.equal((await send('/sesion', { token: admin })).status, 401);
  const token = await signin('admin@example.test');
  sqlite.exec("UPDATE clave_acceso SET huella=printf('%064d', 1) WHERE cuenta_id = 'a'");
  assert.equal((await send('/sesion', { token })).status, 401);
  const reader = await signin('lector@example.test');
  sqlite.exec("UPDATE sesion_privada SET vence = 0 WHERE cuenta_id = 'l'");
  assert.equal((await send('/sesion', { token: reader })).status, 401);
  const enabled = await signin('lector@example.test');
  sqlite.exec("UPDATE cuenta SET activa = 0 WHERE id = 'l'");
  assert.equal((await send('/sesion', { token: enabled })).status, 401);
  delete env.BAGUA_AUTH;
  assert.equal((await send('/sesion', { token: admin })).status, 503);
});

test('Campo conserva una entrega al volver a consultar el expediente', async (t) => {
  const { sqlite, signin, send, run, env } = setup(t);
  const id = '7f107970-1764-5f58-861d-426e18eebae2';
  const service = 'a0b17048-153c-45a8-bfb6-ddfbca9cdbed';
  const participacionId = '3742eb32-0640-4bf1-91e7-51dd871248c3';
  const clave = '4d8c9b55-0273-415d-9cf5-2ace11e452fe';
  sqlite
    .prepare(
      "INSERT INTO catalogo(id,tipo,codigo,nombre,responsable_id) VALUES(?,'servicio','SIM-ORGANICOS','Orgánicos','a')",
    )
    .run(service);
  sqlite
    .prepare(
      `INSERT INTO predio(id,codigo,direccion,estado_ubicacion,evidencia_ubicacion,busqueda,responsable_id)
    VALUES(?,'BG-00001','Calle de ensayo','pendiente','','bg-00001','a')`,
    )
    .run(id);
  const datos = {
    participaciones: [
      {
        id: participacionId,
        servicio_id: service,
        desde: '2026-01-01',
        hasta: null,
        nombre: 'Orgánicos',
      },
    ],
    visitas: [],
  };
  sqlite.exec("INSERT INTO muestra_revision VALUES(1,'activa')");
  sqlite.prepare("INSERT INTO muestra_predio VALUES(?,?,'activa')").run(id, JSON.stringify(datos));
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  const body = {
    clave,
    participacionId,
    fecha: '2026-05-02',
    resultado: 'entrego',
    entregas: [{ material: 'Residuos orgánicos', cantidad: null }],
  };
  const options = { token, method: 'POST', body };
  assert.equal((await send('/visitas', { ...options, token: reader })).status, 403);
  assert.equal((await send('/visitas', options)).status, 201);
  assert.equal((await send('/visitas', options)).status, 200);
  assert.equal(
    (await send('/visitas', { ...options, body: { ...body, clave: crypto.randomUUID() } })).status,
    409,
  );
  assert.equal(
    (await (await send(`/predios/${id}`, { token: reader })).json()).entregas[0].material,
    'Residuos orgánicos',
  );
  assert.equal(
    (await (await send(`/predios/${id}/operacion`, { token: reader })).json()).participaciones[0]
      .entregas,
    1,
  );
  env.ASSETS = {
    fetch: () =>
      Response.json({ fecha: body.fecha, participantes: [{ participacionId, resultado: null }] }),
  };
  const field = await run('/api/gestion/campo?servicio=organicos', { headers: { Cookie: reader } });
  assert.equal((await field.json()).participantes[0].resultado, 'entrego');
});

test('la muestra conecta expedientes, servicios y visitas sin exponer documentos', async (t) => {
  const { sqlite, signin, send, env, run } = setup(t);
  const id = '7f107970-1764-5f58-861d-426e18eebae2';
  const service = 'a0b17048-153c-45a8-bfb6-ddfbca9cdbed';
  const serviceData = { id: service, codigo: 'SIM-ORGANICOS', nombre: 'Orgánicos' };
  const participation = {
    id: 'p',
    servicio_id: service,
    desde: '2026-05-01',
    hasta: null,
    nombre: 'Orgánicos',
  };
  const delivery = {
    id: 'e',
    fecha: '2026-11-07',
    servicio_id: service,
    visita_id: 'v',
    material: 'Residuos orgánicos',
    cantidad: '2.5',
    unidad: 'kg',
    anulada: false,
  };
  const visit = {
    id: 'v',
    fecha: '2026-11-07',
    servicio_id: service,
    participacion_id: 'p',
    resultado: 'entrego',
    origen: 'qr',
    sector: 'Cercado',
    anulada: false,
  };
  const datos = {
    entregas: [delivery],
    participaciones: [participation],
    asignaciones: [],
    visitas: [visit],
  };
  sqlite
    .prepare(
      "INSERT INTO catalogo(id,tipo,codigo,nombre,responsable_id) VALUES(?,'servicio',?,?,'a')",
    )
    .run(service, serviceData.codigo, serviceData.nombre);
  sqlite
    .prepare(
      `INSERT INTO predio(id,codigo,direccion,estado_ubicacion,evidencia_ubicacion,busqueda,responsable_id)
    VALUES(?,'BG-00001','Calle de prueba','pendiente','','bg-00001','a')`,
    )
    .run(id);
  sqlite.exec("INSERT INTO muestra_revision VALUES(1,'activa')");
  sqlite.prepare("INSERT INTO muestra_predio VALUES(?,?,'activa')").run(id, JSON.stringify(datos));
  const results = previewResults({ predios: [{ datos }], servicios: [serviceData] }, '2026-12-01');
  assert.equal(results.servicios[0].conEntrega, 1);
  assert.equal(results.servicios[0].hogaresConEntrega, 1);
  assert.equal(results.servicios[0].inscritos, 1);
  assert.equal(results.meses[0].kg, 2.5);
  const token = await signin('lector@example.test');
  const detail = await (await send(`/predios/${id}`, { token })).json();
  assert.deepEqual(detail.personas, []);
  assert.deepEqual(detail.entregas, [delivery]);
  const operation = await (await send(`/predios/${id}/operacion`, { token })).json();
  assert.equal(operation.participaciones[0].entregas, 1);
  assert.equal(operation.participaciones[0].recientes[0].kg, 2.5);
  const servicePath = `/servicios/${service}/operacion?tipo=entregas`;
  assert.equal((await send(servicePath)).status, 401);
  assert.equal((await send('/auditoria', { token })).status, 403);
  const admin = await signin('admin@example.test');
  const audit = await (await send('/auditoria?accion=predio.creado', { token: admin })).json();
  assert.equal(audit.items[0].predio_id, id);
  const listing = await (await send(servicePath, { token })).json();
  assert.equal(listing.items[0].predio_id, id);
  assert.equal(listing.hayMas, false);
  assert.equal(
    (await send(`/servicios/${service}/operacion?tipo=desconocido`, { token })).status,
    400,
  );
  const visits = await (
    await send(
      '/resultados/visitas?servicio=SIM-ORGANICOS&desde=2026-11-01&hasta=2026-11-30&sector=Cercado',
      { token },
    )
  ).json();
  assert.equal(visits.items[0].kg, 2.5);
  assert.equal(visits.items[0].predioId, id);
  sqlite.exec("UPDATE muestra_revision SET version='siguiente'");
  const outdated = await (await send(`/predios/${id}`, { token })).json();
  assert.deepEqual(outdated.entregas, []);
  assert.equal((await run('/ensayo/resultados.json', { headers: { Cookie: token } })).status, 404);
  env.BAGUA_DEPLOYMENT = 'production';
  assert.equal((await send(servicePath, { token })).status, 403);
});

test('el alias acepta un código abreviado sin invalidar el acceso anterior', async (t) => {
  const { send, sqlite, login, signin } = setup(t);
  const previous = await signin('admin@example.test');
  const code = 'abcz2345mnpq';
  const fingerprint = createHash('sha256').update(code).digest('hex');
  sqlite
    .prepare('INSERT INTO acceso_abreviado VALUES (?,?,?)')
    .run('a', 'presentador', fingerprint);
  assert.equal((await send('/sesion', { token: previous })).status, 200);
  const access = await login('PRESENTADOR', 'ABCZ-2345-MNPQ');
  assert.equal(access.status, 303);
  const token = access.headers.get('Set-Cookie').split(';')[0];
  const session = await (await send('/sesion', { token })).json();
  assert.equal(session.usuario, 'presentador');
  assert.equal(session.rol, 'administrador');
  assert.equal((await login('admin@example.test', code)).status, 401);
  assert.equal((await login('presentador', '0'.repeat(64))).status, 401);
  await signin('admin@example.test');
});

test('el código numérico exige el limitador y conserva el perfil de la cuenta', async (t) => {
  const { env, login, send, sqlite } = setup(t);
  const fingerprint = createHash('sha256').update('012345678901').digest('hex');
  sqlite.prepare('INSERT INTO acceso_presentacion VALUES (?,?,?)').run('l', 'ver', fingerprint);
  assert.equal((await login('ver', '0123 4567 8901')).status, 401);
  env.LOGIN_RATE_LIMIT = { limit: async () => ({ success: false }) };
  assert.equal((await login('ver', '012345678901')).status, 429);
  env.LOGIN_RATE_LIMIT = { limit: async () => ({ success: true }) };
  const response = await login('ver', '0123-4567-8901');
  assert.equal(response.status, 303);
  const token = response.headers.get('Set-Cookie').split(';')[0];
  const session = await (await send('/sesion', { token })).json();
  assert.equal(session.usuario, 'ver');
  assert.equal(session.rol, 'consulta');
  env.BAGUA_DEPLOYMENT = 'production';
  assert.equal((await login('ver', '012345678901')).status, 401);
});

test('predios con ubicación validada, código estable e historial al archivar y restaurar', async (t) => {
  const { send, signin } = setup(t);
  const token = await signin('admin@example.test');
  const input = { codigo: 'QA-01', direccion: 'Jr. Amazonas', sector: 'Área central' };
  const call = (path, method, body) => send(path, { token, method, body });
  const invalid = await call('/predios', 'POST', {
    ...input,
    estadoUbicacion: 'verificada',
  });
  assert.equal(invalid.status, 400);
  const create = await call('/predios', 'POST', input);
  assert.equal(create.status, 201);
  const entry = await create.json();
  const path = `/predios/${entry.id}`;
  assert.equal(entry.sintetica, true);
  assert.equal((await call('/predios', 'POST', input)).status, 409);
  const search = await (await call('/predios?q=area')).json();
  assert.deepEqual(
    search.items.map(({ id }) => id),
    [entry.id],
  );
  const edit = await call(path, 'PUT', {
    datos: { ...input, direccion: 'Jr. Amazonas 200' },
    version: entry.version,
  });
  assert.equal(edit.status, 200);
  const rejected = await call(path, 'PUT', { datos: { ...input, codigo: 'OTRO' }, version: 2 });
  assert.equal((await rejected.json()).error.code, 'ORIGIN_KEY_IMMUTABLE');
  const reader = await signin('lector@example.test');
  const archive = { archivado: true, motivo: 'Verificación de archivo reversible', version: 2 };
  assert.equal(
    (await send(path + '/archivo', { token: reader, method: 'POST', body: archive })).status,
    403,
  );
  const competing = await Promise.all([
    call(path + '/archivo', 'POST', archive),
    call(path + '/archivo', 'POST', archive),
  ]);
  assert.deepEqual(competing.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await (await call('/predios')).json()).total, 0);
  assert.equal((await (await call('/predios?archivo=archivados')).json()).total, 1);
  const archived = await call(path, 'PUT', { datos: input, version: 3 });
  assert.equal((await archived.json()).error.code, 'PREDIO_ARCHIVED');
  assert.equal(
    (await call(path + '/archivo', 'POST', { ...archive, archivado: false, version: 3 })).status,
    200,
  );
  const detail = await (await call(path)).json();
  assert.equal(detail.predio.direccion, 'Jr. Amazonas 200');
  assert.equal(detail.predio.version, 4);
  assert.deepEqual(
    detail.historial.map(({ accion }) => accion),
    ['predio.restaurado', 'predio.archivado', 'predio.actualizado', 'predio.creado'],
  );
  assert.deepEqual((await (await send(path, { token: reader })).json()).historial, []);
});

test('las escrituras requieren administrador, mismo origen y destino sintético explícito', async (t) => {
  const { send, sqlite, env, signin } = setup(t);
  const options = {
    method: 'POST',
    body: { codigo: 'TEST-1', nombre: 'Papel' },
    token: await signin('admin@example.test'),
  };
  const endpoint = '/catalogos/materiales';
  const lector = await signin('lector@example.test');
  assert.equal((await send(endpoint, { ...options, token: lector })).status, 403);
  assert.equal(
    (await send(endpoint, { ...options, site: 'https://otro.example.test' })).status,
    403,
  );
  env.BAGUA_DEPLOYMENT = 'production';
  assert.equal((await send(endpoint, options)).status, 403);
  env.BAGUA_DEPLOYMENT = 'test';
  sqlite.exec('DELETE FROM configuracion');
  assert.equal((await send(endpoint, options)).status, 403);
  assert.equal(sqlite.prepare('SELECT count(*) AS total FROM historial_catalogo').get().total, 0);
});

test('alta única, consulta, desactivación autorizada e historial atómico', async (t) => {
  const { send, sqlite, signin } = setup(t);
  const token = await signin('admin@example.test');
  const endpoint = '/catalogos/materiales';
  assert.equal(
    (await send(endpoint, { token, method: 'POST', body: { codigo: 'PAPEL', nombre: 'Papel' } }))
      .status,
    400,
  );
  const create = () =>
    send(endpoint, { token, method: 'POST', body: { codigo: 'TEST-PAP', nombre: 'Papel' } });
  const responses = await Promise.all([create(), create()]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
  const entry = await responses.find(({ status }) => status === 201).json();
  assert.equal(entry.activo, true);
  assert.equal((await (await send(endpoint, { token })).json()).items.length, 1);
  const update = () =>
    send(`${endpoint}/${entry.id}`, { token, method: 'PATCH', body: { activo: false } });

  sqlite.exec(
    "CREATE TRIGGER fallo_auditoria BEFORE INSERT ON historial_catalogo BEGIN SELECT RAISE(ABORT, 'audit failure'); END;",
  );
  await assert.rejects(update, /audit failure/);
  assert.equal(sqlite.prepare('SELECT activo FROM catalogo').get().activo, 1);
  sqlite.exec('DROP TRIGGER fallo_auditoria');
  assert.equal((await update()).status, 200);
  assert.equal((await (await send(endpoint, { token })).json()).items.length, 0);
  const log = sqlite
    .prepare('SELECT usuario_id, accion, anterior, nuevo FROM historial_catalogo ORDER BY id')
    .all();
  assert.deepEqual(
    log.map((r) => r.accion),
    ['catalogo.material.creado', 'catalogo.material.estado'],
  );
  assert.equal(log[1].usuario_id, 'a');
  assert.equal(JSON.parse(log[1].anterior).activo, 1);
  assert.equal(JSON.parse(log[1].nuevo).activo, 0);
});
