import { z } from 'zod';
import {
  importInput,
  isCompany,
  nameKey,
  normalizeDocument,
  parseAddress,
  strip,
} from '../../../backend/src/modules/gestion/padron-contract.ts';
import { failure, fixtureBlocked, json, readInput, testGuard } from './http.mjs';

const input = importInput.extend({
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
const bad = () =>
  failure(
    400,
    'INVALID_INPUT',
    'Revisa el archivo, las columnas asignadas y el contenido de las filas.',
  );
const stale = () =>
  failure(409, 'PADRON_STALE', 'Los registros cambiaron. Vuelve a validar la carga.');
const normalization = (value) => strip(value).trim().replace(/\s+/g, ' ');
const exactAddress = (value) => value.toLowerCase().trim().replace(/\s+/g, ' ');
const identityName = (value) => nameKey(value) || normalization(value);
const author = "EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol='administrador')";
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());

async function fingerprint(value) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function group(items, key) {
  const groups = new Map();
  for (const item of items) {
    const value = key(item);
    if (value === null || value === '') continue;
    const entries = groups.get(value);
    if (entries) entries.push(item);
    else groups.set(value, [item]);
  }
  return groups;
}

async function getContext(database, data) {
  const service = await database
    .prepare(
      "SELECT id,codigo,nombre FROM catalogo WHERE codigo=? AND tipo='servicio' AND activo=1",
    )
    .bind(`SIM-${data.servicio.toUpperCase()}`)
    .first();
  if (!service) return null;
  const keys = JSON.stringify(
    data.filas.map((r) => [
      r.codigo.toUpperCase(),
      r.codigoPredio?.toUpperCase() ?? '',
      r.direccion,
      normalizeDocument(r.dni).value,
    ]),
  );
  const [clock, prior, predios, participaciones, personas] = await database.batch([
    database.prepare(`SELECT version,coalesce((SELECT version FROM muestra_revision WHERE id=1),'') AS muestra
      FROM padron_control_web WHERE id=1`),
    database
      .prepare(
        `SELECT id,huella,resumen,creado_en AS creadoEn,revertido_en AS revertidoEn
      FROM padron_lote_web WHERE servicio_id=? AND tipo=? AND sha256=? ORDER BY orden DESC LIMIT 1`,
      )
      .bind(service.id, data.tipoGenerador, data.sha256),
    database
      .prepare(
        `WITH keys AS (SELECT value FROM json_each(?))
      SELECT id,codigo,direccion,sector,ubicacion,estado_ubicacion,archivado,version FROM predio
      WHERE codigo COLLATE NOCASE IN (SELECT json_extract(value,'$[1]') FROM keys)
        OR direccion COLLATE NOCASE IN (SELECT json_extract(value,'$[2]') FROM keys)
        OR id IN (SELECT predio_id FROM participacion_web_actual WHERE servicio_id=?
          AND codigo_padron COLLATE NOCASE IN (SELECT json_extract(value,'$[0]') FROM keys))`,
      )
      .bind(keys, service.id),
    database
      .prepare(
        `SELECT a.* FROM participacion_web_actual a
      WHERE a.servicio_id=? AND a.desde<=? AND (a.hasta IS NULL OR a.hasta>=?)`,
      )
      .bind(service.id, today(), today()),
    database
      .prepare(
        `SELECT id,nombre,documento,tipo FROM persona_web
      WHERE documento IN (SELECT json_extract(value,'$[3]') FROM json_each(?))
        OR id IN (SELECT representante_id FROM padron_membresia_vigente WHERE servicio_id=?)`,
      )
      .bind(keys, service.id),
  ]);
  return {
    service,
    clock: clock.results[0],
    prior: prior.results[0],
    predios: predios.results,
    participaciones: participaciones.results,
    personas: personas.results,
  };
}

function review(data, ctx) {
  const property = new Map(ctx.predios.map((p) => [p.id, p]));
  const byPropertyCode = new Map(ctx.predios.map((p) => [p.codigo.toUpperCase(), p]));
  const byAddress = group(ctx.predios, (p) => exactAddress(p.direccion));
  const byMemberCode = group(ctx.participaciones, (p) => p.codigo_padron?.toUpperCase() ?? null);
  const byProperty = group(ctx.participaciones, (p) => p.predio_id);
  const byDoc = new Map(ctx.personas.filter((p) => p.documento).map((p) => [p.documento, p]));
  const byPerson = new Map(ctx.personas.map((p) => [p.id, p]));
  const usedRows = new Set();
  const usedKeys = new Map();
  const seenDocs = new Map();
  const domestic = data.tipoGenerador === 'domiciliario';

  return data.filas.map((r) => {
    const errores = [];
    const avisos = [];
    const codigo = r.codigo.toUpperCase();
    const doc = normalizeDocument(r.dni);
    const nombre = identityName(r.representante);
    let habitantes = null;
    if (!r.direccion && !r.codigoPredio)
      errores.push('Indica la dirección o el código del predio.');
    if (r.representante.length < 5) errores.push('Indica el nombre y apellidos del representante.');
    if (!doc.valid || (r.dni && !/^[\d\s.-]+$/.test(r.dni)))
      errores.push('El documento requiere 8 cifras de DNI o 11 cifras de RUC.');
    if (doc.fixed) avisos.push('Se restableció el cero inicial del DNI.');
    if (domestic && r.habitantes) {
      habitantes = Number(r.habitantes);
      if (!/^\d{1,2}$/.test(r.habitantes) || habitantes < 1 || habitantes > 60)
        errores.push('Habitantes debe ser un entero entre 1 y 60.');
    }
    if (domestic && !r.habitantes) avisos.push('El anexo del MINAM pide el número de habitantes.');
    if (!domestic && r.establecimiento.length < 3) errores.push('Indica el establecimiento.');

    const codeMatches = byMemberCode.get(codigo) ?? [];
    const exactMatches =
      r.direccion && parseAddress(r.direccion).numero !== null
        ? (byAddress.get(exactAddress(r.direccion)) ?? [])
        : [];
    const explicit = r.codigoPredio ? byPropertyCode.get(r.codigoPredio.toUpperCase()) : null;
    if (r.codigoPredio && !explicit) errores.push('El código de predio indicado no existe.');
    if (codeMatches.length > 1)
      errores.push('El código de padrón corresponde a más de una inscripción.');
    if (!explicit && !codeMatches.length && exactMatches.length > 1)
      errores.push('La dirección corresponde a varios predios. Indica su código exacto.');
    const byCode = codeMatches[0];
    const matched = explicit ?? (byCode ? property.get(byCode.predio_id) : exactMatches[0]) ?? null;
    if (byCode && (!matched || matched.id !== byCode.predio_id))
      errores.push('El código de padrón y el predio corresponden a registros distintos.');
    if (matched?.archivado) errores.push('Restaura el predio archivado antes de inscribirlo.');
    if (matched && exactMatches.length === 1 && exactMatches[0].id !== matched.id)
      errores.push('La dirección y el código identifican predios distintos.');
    const memberships = byProperty.get(matched?.id) ?? [];
    if (memberships.length > 1 && !byCode)
      errores.push('Hay varias inscripciones del programa. Indica el código de padrón.');
    const member = byCode ?? memberships[0] ?? null;
    if (codigo && member?.codigo_padron && codigo !== member.codigo_padron.toUpperCase())
      errores.push('El predio ya tiene otro código en este programa.');
    if (!matched && r.direccion.length < 4)
      errores.push('Indica una dirección para el nuevo expediente.');
    if (!matched && r.direccion) avisos.push('Se abrirá un expediente pendiente de ubicar.');
    for (const key of [
      codigo ? `padron:${codigo}` : '',
      matched ? `predio:${matched.id}` : `dir:${exactAddress(r.direccion)}`,
    ].filter(Boolean)) {
      if (usedKeys.has(key))
        errores.push(`El mismo registro aparece en la fila ${usedKeys.get(key)}.`);
      else usedKeys.set(key, r.fila);
    }
    if (usedRows.has(r.fila)) errores.push('El número de fila está repetido.');
    usedRows.add(r.fila);

    if (doc.value && seenDocs.has(doc.value) && seenDocs.get(doc.value) !== nombre)
      errores.push('El mismo documento tiene dos nombres distintos en el archivo.');
    if (doc.value) seenDocs.set(doc.value, nombre);
    const currentPerson = byPerson.get(member?.representante_id);
    const person =
      byDoc.get(doc.value) ??
      (!doc.value && currentPerson && identityName(currentPerson.nombre) === nombre
        ? currentPerson
        : null);
    if (person && identityName(person.nombre) !== nombre)
      errores.push('El documento ya corresponde a un representante con un nombre distinto.');
    if (!doc.value && currentPerson && !person)
      errores.push('Indica el documento para cambiar el representante de la inscripción.');

    return {
      fila: r.fila,
      estado: errores.length ? 'error' : member ? 'actualiza' : 'nuevo',
      errores,
      avisos,
      predio: matched
        ? { id: matched.id, codigo: matched.codigo, direccion: matched.direccion }
        : null,
      ubicacion:
        matched?.ubicacion && matched.estado_ubicacion !== 'conflictiva'
          ? { base: 'predio' }
          : null,
      guard: matched?.version ?? null,
      member,
      person,
      documento: doc.value,
      habitantes,
    };
  });
}

const summarize = (rows) => ({
  filas: rows.length,
  nuevos: rows.filter((r) => r.estado === 'nuevo').length,
  actualizados: rows.filter((r) => r.estado === 'actualiza').length,
  errores: rows.filter((r) => r.estado === 'error').length,
  conAvisos: rows.filter((r) => r.avisos.length).length,
  sinUbicar: rows.filter((r) => r.estado !== 'error' && !r.ubicacion).length,
});

function publicReview(row) {
  const { fila, estado, errores, avisos, predio, ubicacion } = row;
  return { fila, estado, errores, avisos, predio, ubicacion };
}

function allocations(data, rows) {
  const assigned = new Map();
  const now = today();
  return rows.map((row, index) => {
    const r = data.filas[index];
    const predioId = row.predio?.id ?? crypto.randomUUID();
    const partId = row.member?.id ?? crypto.randomUUID();
    const personaId = row.person?.id ?? assigned.get(row.documento) ?? crypto.randomUUID();
    if (row.documento) assigned.set(row.documento, personaId);
    return {
      fila: r.fila,
      predioId,
      nuevo: !row.predio,
      version: row.guard ?? 1,
      partId,
      personaId,
      direccion: r.direccion,
      sector: r.sector || null,
      busqueda: normalization([`PAD-${predioId}`, r.direccion, r.sector].join(' ')),
      nombre: r.representante,
      documento: row.documento,
      tipoPersona: isCompany(r.representante, row.documento) ? 'juridica' : 'natural',
      codigoPadron:
        row.member?.codigo_padron ||
        r.codigo.toUpperCase() ||
        `WEB-${partId.slice(0, 8).toUpperCase()}`,
      desde: row.member?.desde ?? now,
      hasta: row.member?.hasta ?? null,
      habitantes: row.habitantes,
      establecimiento: r.establecimiento || null,
      tipoEstablecimiento: r.tipoEstablecimiento || null,
    };
  });
}

async function apply(database, ctx, data, rows, resumen, huella, actor) {
  const id = crypto.randomUUID();
  const entries = allocations(data, rows);
  const statements = [
    database
      .prepare(
        `
    INSERT INTO padron_lote_web(id,archivo,sha256,huella,servicio_id,tipo,filas,resumen,version_esperada,muestra_esperada,responsable_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)
  `,
      )
      .bind(
        id,
        data.archivo,
        data.sha256,
        huella,
        ctx.service.id,
        data.tipoGenerador,
        entries.length,
        JSON.stringify(resumen),
        ctx.clock.version,
        ctx.clock.muestra,
        actor.id,
      ),
  ];
  for (let offset = 0; offset < entries.length; offset += 250) {
    const encoded = JSON.stringify(entries.slice(offset, offset + 250));
    statements.push(
      database
        .prepare(
          `INSERT INTO predio(id,codigo,direccion,sector,busqueda,estado_ubicacion,evidencia_ubicacion,responsable_id)
        SELECT value->>'predioId','PAD-'||(value->>'predioId'),value->>'direccion',value->>'sector',value->>'busqueda',
          'pendiente','',? FROM json_each(?) WHERE value->>'nuevo'=1`,
        )
        .bind(actor.id, encoded),
      database
        .prepare(
          `INSERT INTO persona_web(id,codigo,nombre,tipo,documento,responsable_id)
        SELECT value->>'personaId','PER-'||(value->>'personaId'),value->>'nombre',value->>'tipoPersona',value->>'documento',?
        FROM json_each(?) WHERE true ON CONFLICT(id) DO NOTHING`,
        )
        .bind(actor.id, encoded),
      database
        .prepare(
          `INSERT INTO padron_fila_web(lote_id,fila,participacion_id,predio_id,predio_version,representante_id,
        codigo_padron,desde,hasta,habitantes,establecimiento,tipo_establecimiento,zona)
        SELECT ?,value->>'fila',value->>'partId',value->>'predioId',value->>'version',value->>'personaId',
          value->>'codigoPadron',value->>'desde',value->>'hasta',value->>'habitantes',value->>'establecimiento',
          value->>'tipoEstablecimiento',value->>'sector' FROM json_each(?)`,
        )
        .bind(id, encoded),
    );
  }
  try {
    await database.batch(statements);
  } catch (error) {
    const message = String(error?.message ?? '');
    if (/PADRON_STALE|UNIQUE constraint failed/.test(message)) return stale();
    if (message.includes('PADRON_FORBIDDEN'))
      return failure(403, 'FORBIDDEN', 'El permiso o programa cambió.');
    return failure(500, 'PADRON_WRITE_FAILED', 'La carga no pudo guardarse. Intenta nuevamente.');
  }
  return json({ id, resumen }, 201);
}

async function importRequest(request, database, actor, confirm) {
  const parsed = input.safeParse(await readInput(request, 3_000_000));
  if (!parsed.success) return bad();
  const { revision, ...data } = parsed.data;
  const ctx = await getContext(database, data);
  if (!ctx) return failure(409, 'NO_ACTIVE_SERVICE', 'El programa está desactivado.');
  const huella = await fingerprint(data);
  const previous = ctx.prior;
  if (confirm && previous && !previous.revertidoEn) {
    return previous.huella === huella
      ? json({ id: previous.id, resumen: JSON.parse(previous.resumen) })
      : failure(409, 'PADRON_ALREADY_IMPORTED', 'El archivo original ya se cargó con otros datos.');
  }
  const rows = review(data, ctx);
  const resumen = summarize(rows);
  const expected = await fingerprint([
    actor.id,
    huella,
    ctx.clock,
    rows.map((r) => [r.predio?.id, r.guard, r.member?.id, r.person?.id]),
  ]);
  if (!confirm)
    return json({
      filas: rows.map(publicReview),
      resumen,
      revision: expected,
      yaImportado: previous
        ? { creadoEn: previous.creadoEn, revertidoEn: previous.revertidoEn }
        : null,
    });
  if (revision !== expected) return stale();
  if (resumen.errores)
    return failure(422, 'PADRON_INVALID_ROWS', 'Corrige las filas con errores antes de confirmar.');
  return apply(database, ctx, data, rows, resumen, huella, actor);
}

async function history(database) {
  const { results } = await database
    .prepare(
      `SELECT l.id,l.archivo,c.codigo AS servicio,l.tipo AS tipoGenerador,l.filas,l.resumen,
    l.creado_en AS creadoEn,u.nombre AS usuario,l.revertido_en AS revertidoEn,l.motivo_reversion AS motivoReversion
    FROM padron_lote_web l JOIN catalogo c ON c.id=l.servicio_id JOIN cuenta u ON u.id=l.responsable_id
    ORDER BY l.orden DESC LIMIT 50`,
    )
    .all();
  return json({ items: results.map((l) => ({ ...l, resumen: JSON.parse(l.resumen) })) });
}

async function revert(request, database, actor, id) {
  const parsed = z
    .object({ motivo: z.string().trim().min(5).max(500) })
    .strict()
    .safeParse(await readInput(request));
  if (!z.uuid().safeParse(id).success || !parsed.success) return bad();
  const updated = await database
    .prepare(
      `
    UPDATE padron_lote_web SET revertido_en=strftime('%Y-%m-%dT%H:%M:%fZ','now'),revertido_por=?,motivo_reversion=?
    WHERE id=? AND revertido_en IS NULL AND ${testGuard} AND ${author}
      AND NOT EXISTS (SELECT 1 FROM padron_fila_web f JOIN visita_web v ON v.participacion_id=f.participacion_id
        WHERE f.lote_id=padron_lote_web.id AND v.creado_en>=padron_lote_web.creado_en)
      AND NOT EXISTS (SELECT 1 FROM padron_fila_web f
        JOIN padron_membresia_vigente next ON next.participacion_id=f.participacion_id
        WHERE f.lote_id=padron_lote_web.id AND next.lote_orden>padron_lote_web.orden)
    RETURNING id
  `,
    )
    .bind(actor.id, parsed.data.motivo, id, actor.id)
    .first();
  if (updated) return new Response(null, { status: 204 });
  const prior = await database
    .prepare('SELECT revertido_en FROM padron_lote_web WHERE id=?')
    .bind(id)
    .first();
  if (!prior || prior.revertido_en)
    return failure(404, 'NOT_FOUND', 'Lote no encontrado o revertido.');
  return failure(
    409,
    'PADRON_IN_USE',
    'Hay visitas o cargas posteriores que utilizan esta inscripción.',
  );
}

export async function servePadron(request, database, actor, path, test) {
  if (actor.rol !== 'administrador')
    return failure(403, 'FORBIDDEN', 'Solo administración puede cargar y revisar el padrón.');
  if (!test) return fixtureBlocked();
  if (request.method === 'GET' && path === '/padron/importaciones') return history(database);
  if (request.method === 'POST') {
    if (path === '/padron/importar/validar' || path === '/padron/importar/aplicar')
      return importRequest(request, database, actor, path.endsWith('/aplicar'));
    const batch = /^\/padron\/importaciones\/([^/]+)\/revertir$/.exec(path);
    if (batch) return revert(request, database, actor, batch[1]);
  }
  return failure(404, 'NOT_FOUND', 'Operación de padrón no disponible.');
}
