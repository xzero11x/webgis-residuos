import { failure, fixtureBlocked, json, readInput, testGuard, unavailable } from './http.mjs';
import { searchPredios, servePredios } from './predios.mjs';
import { listParticipants, predioOperation, serviceActivity } from './muestra.mjs';
import { operationalResults, participationResults, resultVisits } from './results.mjs';
import { readAudit } from './audit.mjs';
import { addFieldVisit } from './field.mjs';
import { serveQr } from './qr.mjs';
import { servePadron } from './padron.mjs';
import { servePeople, servePropertyLinks } from './people.mjs';
import { serveUnits } from './units.mjs';
import { serveRoute } from './recorrido.mjs';
import { enroll } from './enroll.mjs';
import { serveWeighing } from './weighing.mjs';
import { serveNotices } from './notices.mjs';
import { editParticipant } from './participants.mjs';

const roleGuard =
  "EXISTS(SELECT 1 FROM cuenta WHERE id = ? AND activa = 1 AND rol = 'administrador')";
const catalogFields = 'id, codigo, nombre, activo, creado_en';
const catalogType = { servicios: 'servicio', materiales: 'material' };
const identifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const publicEntry = (entry) => ({ ...entry, activo: !!entry.activo, sintetico: true });

async function listCatalog(database, type, activeOnly = false) {
  const { results } = await database
    .prepare(
      `SELECT ${catalogFields} FROM catalogo WHERE tipo = ? AND (? = 0 OR activo = 1)
       ORDER BY nombre, codigo`,
    )
    .bind(type, Number(activeOnly))
    .all();
  return results.map(publicEntry);
}

async function writeCatalog(request, database, actor, type, id) {
  const input = await readInput(request);
  let row;
  if (request.method === 'POST' && !id) {
    const code = typeof input?.codigo === 'string' ? input.codigo.trim() : '';
    const name = typeof input?.nombre === 'string' ? input.nombre.trim() : '';
    if (
      Object.keys(input ?? {}).length !== 2 ||
      !/^TEST-[A-Z0-9_-]{1,50}$/.test(code) ||
      name.length < 2 ||
      name.length > 120
    )
      return failure(400, 'INVALID_INPUT', 'Revisa el código y el nombre de catálogo.');
    row = await database
      .prepare(
        `INSERT INTO catalogo (id, tipo, codigo, nombre, responsable_id)
         SELECT ?, ?, ?, ?, ? WHERE ${roleGuard} AND ${testGuard}
         ON CONFLICT (tipo, codigo) DO NOTHING RETURNING ${catalogFields}`,
      )
      .bind(crypto.randomUUID(), type, code, name, actor.id, actor.id)
      .first();
    return row
      ? json(publicEntry(row), 201)
      : failure(409, 'CATALOG_CONFLICT', 'El código ya existe o el acceso cambió.');
  }
  if (request.method === 'PATCH' && id) {
    if (
      !identifier.test(id) ||
      Object.keys(input ?? {}).length !== 1 ||
      typeof input?.activo !== 'boolean'
    )
      return failure(400, 'INVALID_INPUT', 'Revisa el identificador y el estado.');
    row = await database
      .prepare(
        `UPDATE catalogo SET activo = ?, responsable_id = ?
         WHERE id = ? AND tipo = ? AND ${roleGuard} AND ${testGuard} RETURNING ${catalogFields}`,
      )
      .bind(Number(input.activo), actor.id, id, type, actor.id)
      .first();
    return row
      ? json(publicEntry(row))
      : failure(404, 'NOT_FOUND', 'Entrada de catálogo no disponible.');
  }
  return unavailable();
}

export async function serveManagement(request, env, actor) {
  const database = env.GESTION_DB;
  if (!actor) return unavailable();
  const url = new URL(request.url);
  const path = url.pathname.slice('/api/gestion'.length);
  const readOnly = request.method === 'GET' || request.method === 'HEAD';
  if (
    !readOnly &&
    (request.headers.get('X-Bagua-Request') !== '1' ||
      request.headers.get('Origin') !== url.origin ||
      request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !==
        'application/json')
  )
    return failure(403, 'INVALID_ORIGIN', 'Solicitud no permitida.');
  if (readOnly && path === '/sesion') return json(actor);
  if (readOnly && path === '/catalogos/materiales') {
    const items = await listCatalog(database, 'material', true);
    return json({
      items: items.map(({ id, codigo, nombre, activo }) => ({ id, codigo, nombre, activo })),
    });
  }
  if (readOnly && path === '/catalogos') {
    return json({
      servicios: await listCatalog(database, 'servicio'),
      fuentes: [],
      aviso: 'Catálogo de pruebas de BAGUA MASTER.',
    });
  }
  const test =
    env.BAGUA_DEPLOYMENT === 'test' &&
    Boolean(
      await database.prepare("SELECT entorno FROM configuracion WHERE entorno = 'test'").first(),
    );
  if (readOnly && path === '/entorno') {
    return json({ fixturesPermitidos: test, accesoLibre: false });
  }
  if (readOnly && path === '/busqueda')
    return searchPredios(database, url, test && actor.rol !== 'consulta', test);
  if (readOnly && path === '/auditoria')
    return test ? readAudit(database, url, actor) : fixtureBlocked();
  if (
    path.startsWith('/ruta/') ||
    path === '/operacion/dia' ||
    path === '/operacion/cumplimiento' ||
    path === '/operacion/ejecuciones' ||
    path.startsWith('/operacion/ejecuciones/')
  )
    return serveRoute(request, env, actor, path, test);
  if (path === '/vehiculos' || path === '/pesajes' || path.startsWith('/pesajes/'))
    return serveWeighing(request, database, actor, path, test);
  if (path === '/avisos' || path.startsWith('/avisos/'))
    return serveNotices(request, env, actor, path, test);
  if (request.method === 'POST' && path === '/visitas')
    return test ? addFieldVisit(request, database, actor) : fixtureBlocked();
  if (request.method === 'POST' && path === '/empadronamiento')
    return enroll(request, database, actor, test);
  if (path.startsWith('/padron/')) return servePadron(request, database, actor, path, test);
  const qr = await serveQr(request, env, actor, test);
  if (qr) return qr;
  if (path === '/personas' || path.startsWith('/personas/'))
    return servePeople(request, database, actor, path, test);
  const links = /^\/predios\/([^/]+)\/vinculos(?:\/([^/]+)\/cerrar)?$/.exec(path);
  if (links) return servePropertyLinks(request, database, actor, links[1], links[2], test);
  if (path === '/unidades/buscar' || /^\/predios\/[^/]+\/unidades(?:\/|$)/.test(path))
    return serveUnits(request, database, actor, path, test);
  const operation = /^\/predios\/([^/]+)\/operacion$/.exec(path);
  if (readOnly && operation)
    return test ? predioOperation(database, operation[1], request, env) : fixtureBlocked();
  if (path === '/predios' || path.startsWith('/predios/'))
    return servePredios(request, database, actor, test);
  const service = /^\/servicios\/([^/]+)\/operacion$/.exec(path);
  if (readOnly && service)
    return test ? serviceActivity(database, url, service[1]) : fixtureBlocked();
  if (readOnly && path === '/resultados/visitas')
    return test ? resultVisits(database, url) : fixtureBlocked();
  if (readOnly && path === '/resultados/operacion')
    return test ? operationalResults(database) : fixtureBlocked();
  if (readOnly && path === '/participantes')
    return test
      ? listParticipants(
          database,
          url,
          ['administrador', 'gerencia', 'registro'].includes(actor.rol),
        )
      : fixtureBlocked();
  const membership = /^\/participantes\/([^/]+)$/.exec(path);
  if (request.method === 'PUT' && membership)
    return test ? editParticipant(request, database, actor, membership[1]) : fixtureBlocked();
  if (readOnly && path === '/resultados/participacion')
    return test ? participationResults(database, url) : fixtureBlocked();
  const catalog = /^\/catalogos\/(configuracion|servicios|materiales)(?:\/([^/]+))?$/.exec(path);
  if (!catalog) return unavailable();
  if (actor.rol !== 'administrador')
    return failure(403, 'FORBIDDEN', 'Solo administración puede configurar catálogos.');
  if (readOnly && catalog[1] === 'configuracion' && !catalog[2]) {
    const [servicios, materiales] = await Promise.all([
      listCatalog(database, 'servicio'),
      listCatalog(database, 'material'),
    ]);
    return json({ servicios, materiales, aviso: 'Catálogos de prueba no oficiales.' });
  }
  const type = catalogType[catalog[1]];
  if (readOnly || !type) return unavailable();
  if (!test) return fixtureBlocked();
  return writeCatalog(request, database, actor, type, catalog[2]);
}
