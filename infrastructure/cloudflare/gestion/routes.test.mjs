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
  sqlite.exec(readFileSync(new URL('./migrations/0009_qr_web.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0010_padron_web.sql', import.meta.url), 'utf8'));
  sqlite.exec(
    readFileSync(new URL('./migrations/0011_relaciones_web.sql', import.meta.url), 'utf8'),
  );
  sqlite.exec(
    readFileSync(new URL('./migrations/0012_recorrido_web.sql', import.meta.url), 'utf8'),
  );
  sqlite.exec(
    readFileSync(new URL('./migrations/0013_empadronamiento_web.sql', import.meta.url), 'utf8'),
  );
  sqlite.exec(readFileSync(new URL('./migrations/0014_pesaje_web.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./migrations/0015_avisos_web.sql', import.meta.url), 'utf8'));
  sqlite.exec(
    readFileSync(
      new URL('./migrations/0016_ajustes_participacion_web.sql', import.meta.url),
      'utf8',
    ),
  );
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
      batch: async (statements) => {
        sqlite.exec('BEGIN');
        try {
          const results = await Promise.all(statements.map((statement) => statement.all()));
          sqlite.exec('COMMIT');
          return results;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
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

test('el empadronamiento de Campo crea predio, persona, participación y sticker de forma atómica', async (t) => {
  const { signin, send, sqlite } = setup(t);
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  sqlite.exec(
    "INSERT INTO catalogo(id,tipo,codigo,nombre,responsable_id) VALUES('re','servicio','SIM-RECICLABLES','Reciclables','a')",
  );
  const add = (body, who = token) => send('/empadronamiento', { method: 'POST', token: who, body });
  const input = {
    clave: crypto.randomUUID(),
    servicio: 'reciclables',
    tipoGenerador: 'domiciliario',
    predioId: null,
    nuevoPredio: { direccion: 'Pasaje de ensayo 807', lon: -78.53, lat: -5.63 },
    representante: { nombre: 'Persona sintética de ensayo', dni: '90000003' },
    habitantes: 3,
    consentimiento: true,
    sticker: 'generar',
  };
  assert.equal((await add(input, reader)).status, 403);
  assert.equal((await add({ ...input, consentimiento: false })).status, 400);
  assert.equal(
    (await add({ ...input, representante: { ...input.representante, dni: '111' } })).status,
    400,
  );
  const created = await add(input);
  assert.equal(created.status, 201, await created.clone().text());
  const confirmed = await created.json();
  assert.ok(confirmed.sticker);
  const repeated = await add(input);
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json()).sticker, confirmed.sticker);
  assert.equal((await add({ ...input, habitantes: 4 })).status, 409);
  const { id } = sqlite.prepare('SELECT id FROM predio').get();
  const duplicate = {
    ...input,
    clave: crypto.randomUUID(),
    predioId: id,
    nuevoPredio: null,
    representante: { nombre: 'Otra persona sintética', dni: '90000004' },
  };
  assert.equal((await add(duplicate)).status, 409);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM persona_web').get().n, 1);
  const detail = await (await send(`/predios/${id}`, { token })).json();
  assert.equal(detail.participaciones[0].habitantes, 3);
  assert.equal(detail.personas[0].tipo, 'responsable_servicio');
  assert.ok(detail.historial.some(({ accion }) => accion === 'padron.empadronado'));
  assert.equal(sqlite.prepare('SELECT count(*) n FROM codigo_qr_web').get().n, 1);
  const change = {
    servicio: 'reciclables',
    antes: { zona: null, habitantes: 3 },
    cambios: { zona: 'Sector sintético de ensayo', habitantes: 4 },
  };
  const membership = detail.participaciones[0].id;
  const edit = (who, body = change) =>
    send(`/participantes/${membership}`, { token: who, method: 'PUT', body });
  assert.equal((await edit(reader)).status, 403);
  assert.equal((await edit(token)).status, 200);
  assert.equal((await edit(token)).status, 409);
  const renewed = await (await send(`/predios/${id}/operacion`, { token })).json();
  assert.equal(renewed.participaciones[0].habitantes, 4);
  assert.equal(renewed.participaciones[0].zona, change.cambios.zona);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const registered = await send('/visitas', {
    token,
    method: 'POST',
    body: {
      clave: crypto.randomUUID(),
      participacionId: membership,
      fecha: day,
      resultado: 'entrego',
      entregas: [{ material: 'Vidrio', cantidad: null }],
    },
  });
  assert.equal(registered.status, 201);
  const roster = await (await send('/participantes?servicio=reciclables', { token })).json();
  assert.equal(roster.items[0].representante, input.representante.nombre);
  assert.deepEqual(roster.items[0].ultimaVisita, { fecha: day, resultado: 'entrego' });
  const readOnly = await (
    await send('/participantes?servicio=reciclables', { token: reader })
  ).json();
  assert.equal(readOnly.items[0].representante, null);
  const match = await (await send(`/busqueda?q=${input.representante.dni}`, { token })).json();
  assert.equal(match.personas[0].nombre, input.representante.nombre);
  const denied = await (
    await send(`/busqueda?q=${input.representante.dni}`, { token: reader })
  ).json();
  assert.deepEqual(denied.personas, []);
  const report = await send(
    `/resultados/participacion?${new URLSearchParams({
      servicio: 'reciclables',
      desde: day,
      hasta: day,
      sector: change.cambios.zona,
    })}`,
    { token },
  );
  assert.deepEqual(await report.json(), {
    inscritos: 1,
    participaron: 1,
    visitas: 1,
    entrego: 1,
    noEntrego: 0,
    ausente: 0,
    kg: null,
    sectores: [change.cambios.zona],
  });
  assert.equal(
    sqlite
      .prepare("SELECT count(*) n FROM historial_predio WHERE accion='participacion.actualizada'")
      .get().n,
    1,
  );
  const archive = await send(`/predios/${id}/archivo`, {
    token,
    method: 'POST',
    body: {
      archivado: true,
      version: 1,
      motivo: 'Archivo de prueba del participante',
    },
  });
  assert.equal(archive.status, 200);
  const afterArchive = await send(
    `/resultados/participacion?${new URLSearchParams({
      servicio: 'reciclables',
      desde: day,
      hasta: day,
      sector: change.cambios.zona,
    })}`,
    { token },
  );
  const retained = await afterArchive.json();
  assert.equal(retained.inscritos, 0);
  assert.equal(retained.visitas, 1);
});

test('el recorrido de campo registra salida, paso y llegada con estados auditables', async (t) => {
  const { signin, send, sqlite, env } = setup(t);
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const testProgram = {
    id: 'PRG-TEST',
    ruta: 'R-TEST',
    dias: [1, 2, 3, 4, 5, 6, 7],
    servicio: 'organicos',
    horaInicio: '07:00',
    puntos: [{ id: 'PT-A', nombre: 'Punto de prueba', orden: 1, hora: '08:00' }],
  };
  env.PREVIEW_DATA = {
    fetch: async (request) =>
      new URL(request.url).pathname === '/ensayo/operacion/programaciones.json'
        ? Response.json({ items: [testProgram] })
        : new Response(null, { status: 404 }),
  };
  const add = (path, body, who = token) => send(path, { method: 'POST', token: who, body });
  const read = async (path) => {
    const response = await send(path, { token: reader });
    assert.equal(response.status, 200);
    return response.json();
  };
  const body = {
    clave: crypto.randomUUID(),
    programacionId: testProgram.id,
    fecha: date,
    momento: new Date().toISOString(),
    lon: -78.6,
    lat: -5.6,
  };
  assert.equal((await add('/ruta/salida', body, reader)).status, 403);
  assert.equal((await add('/ruta/salida', { ...body, programacionId: 'TEST-OTRA' })).status, 404);
  const starts = await Promise.all([add('/ruta/salida', body), add('/ruta/salida', body)]);
  assert.deepEqual(starts.map((r) => r.status).sort(), [200, 201]);
  assert.equal((await add('/ruta/salida', { ...body, clave: crypto.randomUUID() })).status, 409);
  const path = `/ruta/ejecuciones/${body.clave}`;
  const paso = { clave: crypto.randomUUID(), tipo: 'paso', puntoId: 'PT-A', momento: body.momento };
  assert.equal((await add(`${path}/eventos`, { ...paso, puntoId: 'PT-B' })).status, 400);
  assert.equal((await add(`${path}/interrumpir`, { motivo: 'Avería de ensayo' })).status, 200);
  assert.equal((await add(`${path}/eventos`, paso)).status, 409);
  assert.equal((await add(`${path}/reanudar`, {})).status, 200);
  assert.equal((await add(`${path}/eventos`, paso)).status, 201);
  assert.equal((await add(`${path}/eventos`, paso)).status, 200);
  assert.equal((await add(`${path}/eventos`, { ...paso, clave: crypto.randomUUID() })).status, 409);
  const llegada = {
    clave: crypto.randomUUID(),
    tipo: 'llegada',
    momento: new Date().toISOString(),
  };
  assert.equal((await add(`${path}/eventos`, llegada)).status, 201);
  const detail = await read(`/operacion/ejecuciones/${body.clave}`);
  assert.equal(detail.estado, 'completada');
  assert.equal(detail.puntos[0].momento, body.momento);
  assert.equal(detail.eventos.at(-1).destino, 'planta');
  const board = await read('/operacion/dia');
  assert.equal(board.rutas[0].ejecucionId, body.clave);
  assert.equal(board.rutas[0].pasados, 1);
  assert.equal(board.semana.at(-1).completadas, 1);
  assert.equal((await read('/ruta/dia')).programas[0].ejecucion.puedeRegistrar, false);
  const summary = await read('/operacion/cumplimiento');
  assert.equal(summary.programas[0].completadas, 1);
  assert.equal(summary.programas[0].programadas, 1);
  const runs = await read('/operacion/ejecuciones');
  assert.equal(runs.items[0].id, body.clave);
  assert.equal(runs.items[0].pasos, 1);
  assert.equal(sqlite.prepare('SELECT count(*) AS total FROM recorrido_evento_web').get().total, 4);
});

test('pesaje vincula un ticket neto a la llegada y conserva el historial de anulación', async (t) => {
  const { signin, send, sqlite } = setup(t);
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const id = crypto.randomUUID();
  const program = { nombre: 'Convencional de prueba', destino: 'relleno', puntos: [] };
  const at = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO recorrido_web(id,programacion_id,fecha,programa,conductor_id,salida)
    VALUES(?,'PRG-ENSAYO',?,?,'a',?)`,
    )
    .run(id, date, JSON.stringify(program), at);
  const submit = (ticket, who = token) =>
    send('/pesajes', {
      method: 'POST',
      token: who,
      body: {
        ejecucionId: id,
        destino: 'relleno',
        fecha: date,
        ticket,
        vehiculo: 'Vehículo de ensayo',
        pesoBrutoKg: 12530,
        taraKg: 8500,
      },
    });
  assert.equal((await submit('TEST-01', reader)).status, 403);
  assert.equal((await submit('TEST-01')).status, 409);
  sqlite
    .prepare(
      `INSERT INTO recorrido_evento_web(id,recorrido_id,actor_id,tipo,momento)
    VALUES('evento',?,'a','llegada',?)`,
    )
    .run(id, at);
  let list = await (await send('/pesajes', { token: reader })).json();
  assert.equal(list.pendientes[0].ejecucionId, id);
  const response = await submit('TEST-01');
  assert.equal(response.status, 201);
  const row = await response.json();
  assert.equal(row.pesoNetoKg, 4030);
  assert.equal((await submit('TEST-02')).status, 409);
  list = await (await send('/pesajes', { token: reader })).json();
  assert.deepEqual(list.pendientes, []);
  assert.equal(list.items[0].ticket, 'TEST-01');
  const cancelled = await send(`/pesajes/${row.id}/anular`, {
    token,
    method: 'POST',
    body: { motivo: 'Ensayo de anulación' },
  });
  assert.equal(cancelled.status, 204);
  list = await (await send('/pesajes', { token: reader })).json();
  assert.deepEqual(list.items, []);
  assert.equal(list.pendientes[0].ejecucionId, id);
  assert.equal(
    sqlite.prepare('SELECT motivo_anulacion FROM pesaje_web').get().motivo_anulacion,
    'Ensayo de anulación',
  );
});

test('avisos de ruta se publican, suspende la salida y conserva retiro con autorización', async (t) => {
  const { signin, send, sqlite, env } = setup(t);
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const p = {
    id: 'PRG-TEST',
    dias: [1, 2, 3, 4, 5, 6, 7],
    servicio: 'organicos',
    horaInicio: '07:00',
    puntos: [],
  };
  env.PREVIEW_DATA = {
    fetch: async (r) =>
      new URL(r.url).pathname.endsWith('/programaciones.json')
        ? Response.json({ items: [p] })
        : new Response(null, { status: 404 }),
  };
  const post = (path, body, who = token) => send(path, { method: 'POST', token: who, body });
  const draft = {
    tipo: 'suspension',
    titulo: 'Ensayo de suspensión de ruta',
    mensaje: 'Presentación privada de ensayo.',
    desde: date,
    hasta: date,
    programaciones: [p.id],
  };
  assert.equal((await post('/avisos', draft, reader)).status, 403);
  assert.equal((await post('/avisos', { ...draft, programaciones: ['OTRA'] })).status, 400);
  const created = await post('/avisos', draft);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const api = async (path) => (await send(path, { token: reader })).json();
  assert.equal((await api('/ruta/dia')).avisos[0].id, id);
  assert.equal((await api('/operacion/dia')).rutas[0].situacion, 'suspendida');
  const salida = {
    clave: crypto.randomUUID(),
    programacionId: p.id,
    fecha: date,
    momento: new Date().toISOString(),
  };
  assert.equal((await post('/ruta/salida', salida)).status, 409);
  assert.equal(
    (await post(`/avisos/${id}/retirar`, { motivo: 'Retiro de ensayo' }, reader)).status,
    403,
  );
  assert.equal((await post(`/avisos/${id}/retirar`, { motivo: 'Retiro de ensayo' })).status, 204);
  assert.deepEqual((await api('/ruta/dia')).avisos, []);
  assert.equal((await api('/avisos?todos=1')).items[0].motivoRetiro, 'Retiro de ensayo');
  assert.equal((await post('/ruta/salida', salida)).status, 201);
  assert.equal(sqlite.prepare('SELECT retirado_por FROM aviso_web').get().retirado_por, 'a');
});

test('personas y unidades mantienen su alcance, vigencia, historial y permisos', async (t) => {
  const { signin, send, sqlite } = setup(t);
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  const add = (path, body, who = token) => send(path, { method: 'POST', token: who, body });
  const read = async (path, who = token) => {
    const get = await send(path, { token: who });
    assert.equal(get.status, 200);
    return get.json();
  };
  const p = await (
    await add('/predios', {
      codigo: 'TEST-P-01',
      direccion: 'Calle Ensayo 801',
      estadoUbicacion: 'pendiente',
    })
  ).json();
  const other = await (
    await add('/predios', {
      codigo: 'TEST-P-02',
      direccion: 'Calle Ensayo 802',
      estadoUbicacion: 'pendiente',
    })
  ).json();
  const persona = { codigo: 'TEST-PER-01', nombre: 'Persona Ficticia Vínculos', tipo: 'natural' };
  const periodo = {
    desde: '2026-04-01',
    hasta: null,
    evidencia: 'Prueba de relaciones y su alcance',
  };
  const links = `/predios/${p.id}/vinculos`;
  assert.equal((await add(links, { persona, tipo: 'ocupante', periodo }, reader)).status, 403);
  const link = await add(links, { persona, tipo: 'ocupante', periodo });
  assert.equal(link.status, 201);
  const { persona_id: personId } = await link.json();
  assert.equal((await add(links, { personaId: personId, tipo: 'ocupante', periodo })).status, 409);
  assert.equal((await send(`/personas/${personId}/predios`, { token: reader })).status, 403);
  assert.equal((await read(`/personas/${personId}/predios`)).vinculos[0].predio_id, p.id);
  const visibleSearch = (await read('/busqueda?q=Ficticia')).personas;
  assert.equal(visibleSearch[0].id, personId);
  assert.deepEqual((await read('/busqueda?q=Ficticia', reader)).personas, []);
  assert.equal((await read(`/predios/${p.id}`)).personas[0].persona_id, personId);
  assert.deepEqual((await read(`/predios/${p.id}`, reader)).personas, []);

  const unitPath = `/predios/${p.id}/unidades`;
  const data = {
    codigo: 'A1',
    tipo: 'seccion',
    nombre: 'Segundo nivel',
    evidencia: 'Prueba de unidad',
  };
  assert.equal((await add(unitPath, data, reader)).status, 403);
  const created = await add(unitPath, data);
  assert.equal(created.status, 201);
  const { id: unitId } = await created.json();
  assert.equal((await add(unitPath, { ...data, codigo: 'a1' })).status, 409);
  const unitLink = `${unitPath}/${unitId}/relaciones`;
  assert.equal(
    (
      await add(`/predios/${other.id}/unidades/${unitId}/relaciones`, {
        personaId: personId,
        tipo: 'responsable',
        periodo,
      })
    ).status,
    404,
  );
  const relation = await add(unitLink, { personaId: personId, tipo: 'responsable', periodo });
  assert.equal(relation.status, 201);
  const rel = await relation.json();
  assert.equal(
    (await add(unitLink, { personaId: personId, tipo: 'responsable', periodo })).status,
    409,
  );
  assert.deepEqual((await read(unitLink, reader)).items, []);
  const close = { hasta: '2026-05-01', motivo: 'Cierre de prueba', version: 1 };
  assert.equal((await add(`${unitLink}/${rel.id}/cerrar`, { ...close, version: 9 })).status, 409);
  assert.equal((await add(`${unitLink}/${rel.id}/cerrar`, close)).status, 200);
  assert.equal((await read(`/personas/${personId}/predios`)).unidades[0].hasta, '2026-05-01');
  const archive = `/predios/${p.id}/archivo`;
  assert.equal(
    (await add(archive, { archivado: true, version: 1, motivo: 'Archivo de prueba' })).status,
    200,
  );
  assert.equal((await add(unitPath, { ...data, codigo: 'B1' })).status, 409);
  assert.equal((await read(unitPath)).items.length, 1);
  assert.equal(
    (await add(archive, { archivado: false, version: 2, motivo: 'Restauración de prueba' })).status,
    200,
  );
  assert.equal((await read('/unidades/buscar?q=Segundo')).items[0].id, unitId);
  assert.ok(
    sqlite
      .prepare(
        "SELECT 1 FROM historial_predio WHERE predio_id=? AND accion='unidad.relacion_cerrada'",
      )
      .get(p.id),
  );
});

test('el padrón valida, concilia, conserva una revisión y revierte sin borrar expedientes', async (t) => {
  const { signin, send, sqlite } = setup(t);
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  const service = 'a0b17048-153c-45a8-bfb6-ddfbca9cdbed';
  sqlite
    .prepare(
      "INSERT INTO catalogo(id,tipo,codigo,nombre,responsable_id) VALUES(?,'servicio','SIM-ORGANICOS','Orgánicos','a')",
    )
    .run(service);
  const data = {
    servicio: 'organicos',
    tipoGenerador: 'domiciliario',
    archivo: 'Ensayo.csv',
    sha256: '0'.repeat(64),
    filas: [
      {
        fila: 2,
        codigo: 'TST-A-01',
        direccion: 'Jirón Ensayo 399',
        representante: 'Persona Sintética Uno',
        dni: '00000521',
        habitantes: '4',
      },
    ],
  };
  const path = '/padron/importar';
  const mutate = (url, body, who = token) => send(url, { method: 'POST', token: who, body });
  const validate = async (rows) => {
    const response = await mutate(`${path}/validar`, rows);
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await mutate(`${path}/validar`, data, reader)).status, 403);
  assert.equal((await send('/padron/importaciones', { token: reader })).status, 403);
  const malformed = await validate({
    ...data,
    filas: [data.filas[0], { ...data.filas[0], fila: 3 }],
  });
  assert.equal(malformed.resumen.errores, 1);
  assert.equal(
    (
      await mutate(`${path}/aplicar`, {
        ...data,
        filas: [data.filas[0], { ...data.filas[0], fila: 3 }],
        revision: malformed.revision,
      })
    ).status,
    422,
  );
  const preview = await validate(data);
  assert.equal(preview.resumen.nuevos, 1);
  assert.equal(preview.resumen.sinUbicar, 1);
  assert.equal((await mutate(`${path}/aplicar`, data)).status, 409);
  const saved = await mutate(`${path}/aplicar`, { ...data, revision: preview.revision });
  assert.equal(saved.status, 201);
  const original = await saved.json();
  assert.equal(
    (await (await mutate(`${path}/aplicar`, { ...data, revision: preview.revision })).json()).id,
    original.id,
  );
  const source = sqlite
    .prepare('SELECT * FROM participacion_web_actual WHERE codigo_padron=?')
    .get('TST-A-01');
  assert.ok(source);
  assert.equal(
    (await (await send(`/predios/${source.predio_id}`, { token })).json()).participaciones[0].id,
    source.id,
  );
  assert.equal(
    (await (await send(`/servicios/${service}/operacion?tipo=participaciones`, { token })).json())
      .items[0].codigoPadron,
    'TST-A-01',
  );
  const field = await (await send('/campo?servicio=organicos&vista=padron', { token })).json();
  assert.ok(field.participantes.some((p) => p.participacionId === source.id));
  const data2 = {
    ...data,
    sha256: '1'.repeat(64),
    filas: data.filas.map((r) => ({ ...r, habitantes: '5' })),
  };
  const preview2 = await validate(data2);
  assert.equal(preview2.resumen.actualizados, 1);
  sqlite.prepare('UPDATE predio SET version=version+1 WHERE id=?').run(source.predio_id);
  assert.equal(
    (await mutate(`${path}/aplicar`, { ...data2, revision: preview2.revision })).status,
    409,
  );
  assert.equal(sqlite.prepare('SELECT count(*) AS total FROM padron_lote_web').get().total, 1);
  const refreshed = await validate(data2);
  const saved2 = await mutate(`${path}/aplicar`, { ...data2, revision: refreshed.revision });
  assert.equal(saved2.status, 201);
  const next = await saved2.json();
  assert.equal(
    sqlite
      .prepare('SELECT habitantes FROM padron_membresia_vigente WHERE participacion_id=?')
      .get(source.id).habitantes,
    5,
  );
  const revert = (id) =>
    mutate(`/padron/importaciones/${id}/revertir`, { motivo: 'Reversión de ensayo' });
  assert.equal((await revert(original.id)).status, 409);
  assert.equal((await revert(next.id)).status, 204);
  assert.equal(
    sqlite
      .prepare('SELECT habitantes FROM padron_membresia_vigente WHERE participacion_id=?')
      .get(source.id).habitantes,
    4,
  );
  assert.equal((await revert(original.id)).status, 204);
  assert.equal(
    sqlite.prepare('SELECT id FROM participacion_web_actual WHERE id=?').get(source.id),
    undefined,
  );
  assert.ok(sqlite.prepare('SELECT id FROM predio WHERE id=?').get(source.predio_id));
  const history = await (await send('/padron/importaciones', { token })).json();
  assert.equal(history.items.length, 2);
  assert.ok(history.items.every((item) => item.revertidoEn));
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
    fecha: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date()),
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
  const totals = await (await send('/resultados/operacion', { token: reader })).json();
  assert.equal(totals.servicios[0].visitas, 1);
  assert.equal(totals.servicios[0].hogaresConEntrega, 1);
  assert.equal(totals.servicios[0].kg, 0);
  assert.deepEqual(totals.materiales, [
    { material: 'Residuos orgánicos', entregas: 1, medidas: 0, kg: 0 },
  ]);
  const drill = await (
    await send(
      `/resultados/visitas?servicio=SIM-ORGANICOS&desde=${body.fecha}&hasta=${body.fecha}`,
      {
        token: reader,
      },
    )
  ).json();
  assert.equal(drill.items[0].id, clave);
  const activity = await (
    await send(`/servicios/${service}/operacion?tipo=entregas`, { token: reader })
  ).json();
  assert.equal(activity.items[0].predio_id, id);
  assert.equal(activity.items[0].material, 'Residuos orgánicos');
  assert.equal(activity.items[0].cantidad, null);
});

test('el sticker vigente abre el predio privado, registra el origen y se puede reemplazar', async (t) => {
  const { sqlite, signin, send, run, env } = setup(t);
  const codebook = await import('../../../backend/src/shared/codigo-qr.ts');
  const id = '7f107970-1764-5f58-861d-426e18eebae2';
  const service = 'a0b17048-153c-45a8-bfb6-ddfbca9cdbed';
  const participacionId = '3742eb32-0640-4bf1-91e7-51dd871248c3';
  const fecha = '2026-05-02';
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
  sqlite.exec("INSERT INTO muestra_revision VALUES(1,'activa')");
  sqlite.prepare("INSERT INTO muestra_predio VALUES(?,?,'activa')").run(
    id,
    JSON.stringify({
      participaciones: [
        {
          id: participacionId,
          servicio_id: service,
          desde: '2026-01-01',
          hasta: null,
          nombre: 'Orgánicos',
          codigo_padron: 'ORG-1',
        },
      ],
    }),
  );
  env.ASSETS = {
    fetch: () =>
      Response.json({
        fecha,
        programas: [{ id: 'ruta' }],
        participantes: [{ participacionId, predioId: id, programa: 'ruta', horaEstimada: '09:22' }],
      }),
  };
  const token = await signin('admin@example.test');
  const reader = await signin('lector@example.test');
  const issue = (token) => send(`/predios/${id}/qr`, { method: 'POST', body: {}, token });
  assert.equal((await issue(reader)).status, 403);
  const issued = await issue(token);
  assert.equal(issued.status, 201);
  const { codigo } = await issued.json();
  assert.ok(codebook.isValidCode(codigo));
  assert.equal((await (await issue(token)).json()).codigo, codigo);
  assert.equal((await send(`/qr/${codigo}?fecha=${fecha}`)).status, 401);
  assert.equal(
    (await run(`/bagua-master/q/${codigo}`)).headers.get('Location'),
    `/ingresar?destino=%2Fbagua-master%2Fq%2F${codigo}`,
  );
  const scan = await (await send(`/qr/${codigo}?fecha=${fecha}`, { token })).json();
  assert.equal(scan.predio.id, id);
  assert.equal(scan.participaciones[0].horaEstimada, '09:22');
  const publicData = await (
    await run(`/api/bagua-master/qr/${codigo}`, { headers: { Cookie: reader } })
  ).json();
  assert.deepEqual(Object.keys(publicData), ['codigo', 'activo', 'sector', 'servicios']);
  const write = {
    clave: crypto.randomUUID(),
    participacionId,
    fecha,
    resultado: 'no_entrego',
    entregas: [],
    origen: 'qr',
    codigoQr: codigo,
  };
  assert.equal(
    (
      await send('/visitas', {
        token,
        method: 'POST',
        body: { ...write, codigoQr: codebook.newCode() },
      })
    ).status,
    409,
  );
  assert.equal((await send('/visitas', { token, method: 'POST', body: write })).status, 201);
  assert.equal(
    sqlite.prepare('SELECT origen FROM visita_web WHERE id=?').get(write.clave).origen,
    'qr',
  );
  const replacement = await send(`/qr/${codigo}/revocar`, {
    token,
    method: 'POST',
    body: { motivo: 'Etiqueta dañada' },
  });
  assert.equal(replacement.status, 200);
  const { nuevo } = await replacement.json();
  assert.notEqual(nuevo, codigo);
  assert.equal((await send(`/qr/${codigo}`, { token })).status, 410);
  const labels = await (await send('/qr/etiquetas?servicio=organicos', { token })).json();
  assert.equal(labels.etiquetas[0].codigo, nuevo);
  assert.equal(labels.sinCodigo, 0);
  assert.equal((await send('/qr/lote', { token, method: 'POST', body: {} })).status, 201);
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
  const participationPath =
    '/resultados/participacion?servicio=organicos&desde=2026-11-01&hasta=2026-11-30';
  const participationReport = await (await send(participationPath, { token })).json();
  assert.equal(participationReport.participaron, 1);
  assert.equal(participationReport.visitas, 1);
  assert.equal(participationReport.kg, 2.5);
  const download = await send(`${participationPath}&detalle=visitas&formato=csv`, { token });
  assert.equal(download.status, 200);
  assert.match(await download.text(), /Calle de prueba/);
  const participants = await (
    await send('/participantes?servicio=organicos&q=BG-00001', { token })
  ).json();
  assert.equal(participants.items[0].predioId, id);
  env.PREVIEW_DATA = {
    fetch: async () =>
      Response.json({
        items: [
          {
            id: 'programa-1001',
            ruta: 'MUN-1001',
            servicio: 'organicos',
            dias: [1, 2, 3, 4, 5, 6, 7],
            horaInicio: '06:00',
            horaFin: '08:00',
          },
        ],
      }),
  };
  const mapPrograms = await run('/api/bagua-master/servicio/programacion', {
    headers: { Cookie: token },
  });
  assert.equal((await mapPrograms.json()).programaciones[0].ruta, 'MUN-1001');
  const next = await send('/programaciones/proxima?servicio=organicos', { token });
  assert.equal((await next.json()).jornada.id, 'programa-1001');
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
