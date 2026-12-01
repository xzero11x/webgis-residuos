import { z } from 'zod';
import { isValidCode, newCode, normalizeCode } from '../../../backend/src/shared/codigo-qr.ts';
import { serveSnapshot } from '../snapshots.mjs';
import { failure, fixtureBlocked, json, readInput, testGuard } from './http.mjs';
import { activeNotices, matchesNotice } from './notices.mjs';

const kinds = { 'SIM-ORGANICOS': 'organicos', 'SIM-RECICLABLES': 'reciclables' };
const serviceFilter = z.enum(['todos', 'organicos', 'reciclables']).default('todos');
const qrInput = z.string().max(12).transform(normalizeCode).refine(isValidCode);
const revokeInput = z
  .object({ motivo: z.string().trim().min(5).max(300), regenerar: z.boolean().default(true) })
  .strict();
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const notFound = () => failure(404, 'NOT_FOUND', 'Este código no está registrado.');
const forbidden = () => failure(403, 'FORBIDDEN', 'Tu perfil es de consulta.');
const invalid = () => failure(400, 'INVALID_INPUT', 'Revisa el código o los datos del sticker.');
const writer = "EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')";

async function codeStatus(database, id) {
  const { results: historial } = await database
    .prepare(
      `
    SELECT codigo, CASE WHEN revocado_en IS NULL THEN 'activo' ELSE 'revocado' END AS estado,
      generado_en AS generadoEn, revocado_en AS revocadoEn, motivo, escaneos, ultimo_escaneo AS ultimoEscaneo
    FROM codigo_qr_web WHERE predio_id=? ORDER BY generado_en DESC,codigo
  `,
    )
    .bind(id)
    .all();
  return json({ vigente: historial.find((q) => q.estado === 'activo') ?? null, historial });
}

async function issueCode(database, id, actor) {
  const predio = await database.prepare('SELECT archivado FROM predio WHERE id=?').bind(id).first();
  if (!predio) return failure(404, 'NOT_FOUND', 'Predio no encontrado.');
  if (predio.archivado) return failure(409, 'ARCHIVED', 'El predio está archivado.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const created = await database
      .prepare(
        `
      INSERT INTO codigo_qr_web(codigo,predio_id,generado_por)
      SELECT ?,?,? WHERE ${testGuard} AND ${writer}
        AND EXISTS(SELECT 1 FROM predio WHERE id=? AND archivado=0)
      ON CONFLICT DO NOTHING RETURNING codigo
    `,
      )
      .bind(newCode(), id, actor.id, actor.id, id)
      .first();
    if (created) return json({ codigo: created.codigo, nuevo: true }, 201);
    const current = await database
      .prepare('SELECT codigo FROM codigo_qr_web WHERE predio_id=? AND revocado_en IS NULL')
      .bind(id)
      .first();
    if (current) return json({ codigo: current.codigo, nuevo: false });
  }
  return failure(409, 'QR_CONFLICT', 'No se pudo generar el sticker. Revisa el estado del predio.');
}

async function replaceCode(request, database, code, actor) {
  const input = revokeInput.safeParse(await readInput(request));
  if (!input.success) return invalid();
  const { motivo, regenerar } = input.data;
  for (let attempt = 0; attempt < 5; attempt++) {
    const next = regenerar ? newCode() : null;
    const retire = database
      .prepare(
        `
      UPDATE codigo_qr_web SET revocado_por=?,revocado_en=strftime('%Y-%m-%dT%H:%M:%fZ','now'),motivo=?
      WHERE codigo=? AND revocado_en IS NULL AND ${testGuard} AND ${writer}
        AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM codigo_qr_web WHERE codigo=?))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM predio p WHERE p.id=codigo_qr_web.predio_id AND p.archivado=0))
      RETURNING predio_id
    `,
      )
      .bind(actor.id, motivo, code, actor.id, next, next, next);
    const statements = [retire];
    if (next)
      statements.push(
        database
          .prepare(
            `
      INSERT INTO codigo_qr_web(codigo,predio_id,generado_por)
      SELECT ?,predio_id,? FROM codigo_qr_web WHERE codigo=? AND changes()=1
    `,
          )
          .bind(next, actor.id, code),
      );
    const [changed] = await database.batch(statements);
    if (changed.results.length) return json({ revocado: code, nuevo: next });
    const predicate = await database
      .prepare(
        `SELECT q.revocado_en,p.archivado FROM codigo_qr_web q
      JOIN predio p ON p.id=q.predio_id WHERE q.codigo=?`,
      )
      .bind(code)
      .first();
    if (!predicate || predicate.revocado_en) return notFound();
    if (regenerar && predicate.archivado)
      return failure(409, 'ARCHIVED', 'El predio está archivado.');
  }
  return failure(409, 'QR_CONFLICT', 'El sticker cambió. Recarga la ficha.');
}

const members = `
  SELECT a.predio_id, group_concat(DISTINCT a.codigo_padron) AS padron
  FROM participacion_web_actual a JOIN catalogo c ON c.id=a.servicio_id AND c.activo=1
  WHERE c.codigo IN ('SIM-ORGANICOS','SIM-RECICLABLES') AND (?='todos' OR c.codigo=?)
    AND a.desde<=? AND (a.hasta IS NULL OR a.hasta>=?) GROUP BY a.predio_id
`;

async function labels(database, url) {
  const parsed = z
    .object({ servicio: serviceFilter, sector: z.string().max(80).optional() })
    .strict()
    .safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return invalid();
  const { servicio, sector = null } = parsed.data;
  const date = today();
  const { results } = await database
    .prepare(
      `
    SELECT q.codigo,p.id AS predioId,p.codigo AS predioCodigo,p.direccion,p.sector,a.padron
    FROM (${members}) a JOIN predio p ON p.id=a.predio_id AND p.archivado=0
    LEFT JOIN codigo_qr_web q ON q.predio_id=p.id AND q.revocado_en IS NULL
    WHERE (? IS NULL OR p.sector=?) ORDER BY p.sector,p.direccion,p.id
  `,
    )
    .bind(servicio, `SIM-${servicio.toUpperCase()}`, date, date, sector, sector)
    .all();
  const etiquetas = results.filter((q) => q.codigo);
  return json({ etiquetas, sinCodigo: results.length - etiquetas.length });
}

async function issueBatch(request, database, actor) {
  const parsed = z
    .object({ servicio: serviceFilter })
    .strict()
    .safeParse(await readInput(request));
  if (!parsed.success) return invalid();
  const kind = parsed.data.servicio;
  const date = today();
  const { results } = await database
    .prepare(
      `
    SELECT p.id FROM (${members}) a JOIN predio p ON p.id=a.predio_id AND p.archivado=0
    WHERE NOT EXISTS (SELECT 1 FROM codigo_qr_web q WHERE q.predio_id=p.id AND q.revocado_en IS NULL)
  `,
    )
    .bind(kind, `SIM-${kind.toUpperCase()}`, date, date)
    .all();
  if (!results.length) return json({ generados: 0 }, 201);
  const statements = [];
  for (let from = 0; from < results.length; from += 250) {
    const rows = results.slice(from, from + 250).map(({ id }) => [id, newCode()]);
    statements.push(
      database
        .prepare(
          `
      INSERT INTO codigo_qr_web(codigo,predio_id,generado_por)
      SELECT json_extract(q.value,'$[1]'),p.id,? FROM json_each(?) q
      JOIN predio p ON p.id=json_extract(q.value,'$[0]') AND p.archivado=0
      WHERE ${testGuard} AND ${writer} ON CONFLICT DO NOTHING RETURNING 1
    `,
        )
        .bind(actor.id, JSON.stringify(rows), actor.id),
    );
  }
  const applied = await database.batch(statements);
  return json({ generados: applied.reduce((total, row) => total + row.results.length, 0) }, 201);
}

export async function scheduleFor(request, env, id) {
  const data = env.PREVIEW_DATA ?? env.ASSETS;
  if (!data) return [];
  const snapshots = await Promise.all(
    Object.values(kinds).map((kind) => serveSnapshot(request, data, `campo-${kind}`)),
  );
  const published = [];
  const notices = await activeNotices(env.GESTION_DB, today());
  for (const response of snapshots) {
    if (!response.ok) continue;
    const snapshot = await response.json();
    if (!Array.isArray(snapshot.programas) || !Array.isArray(snapshot.participantes)) continue;
    for (const participant of snapshot.participantes.filter((row) => row.predioId === id)) {
      const program =
        snapshot.programas.find((p) => p.id === participant.programa) ??
        (snapshot.programas.length === 1 ? snapshot.programas[0] : null);
      if (program)
        published.push({
          program: {
            ...program,
            horaEstimada: participant.horaEstimada,
            base: 'plano',
            avisos: notices.filter((notice) => matchesNotice(notice, program.id)),
          },
          fecha: snapshot.fecha,
          participacionId: participant.participacionId,
        });
    }
  }
  return published;
}

async function readQr(request, env, code, actor, publicView) {
  const database = env.GESTION_DB;
  const query = z
    .object({ fecha: z.iso.date().optional() })
    .strict()
    .safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return invalid();
  const fecha = query.data.fecha ?? today();
  const row = await database
    .prepare(
      `SELECT q.codigo,q.revocado_en,p.id,p.codigo AS predio_codigo,p.direccion,p.sector,p.archivado
    FROM codigo_qr_web q JOIN predio p ON p.id=q.predio_id WHERE q.codigo=?`,
    )
    .bind(code)
    .first();
  if (!row) return notFound();
  if (publicView) {
    const activo = !row.revocado_en && !row.archivado;
    const schedule = activo ? await scheduleFor(request, env, row.id) : [];
    return json({
      codigo: code,
      activo,
      sector: row.sector,
      servicios: schedule.map(({ program }) => program),
    });
  }
  if (row.revocado_en)
    return failure(410, 'QR_REVOKED', 'Este sticker fue reemplazado. Usa el código vigente.');
  if (actor.rol !== 'consulta')
    await database
      .prepare(
        `UPDATE codigo_qr_web SET escaneos=escaneos+1,
    ultimo_escaneo=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE codigo=? AND revocado_en IS NULL`,
      )
      .bind(code)
      .run();
  const [part, imported, recorded, schedule] = await Promise.all([
    database
      .prepare(
        `SELECT a.id, a.codigo_padron, c.nombre,c.codigo FROM participacion_web_actual a
      JOIN catalogo c ON c.id=a.servicio_id AND c.activo=1 WHERE a.predio_id=? AND a.desde<=?
        AND (a.hasta IS NULL OR a.hasta>=?) ORDER BY c.nombre,a.id`,
      )
      .bind(row.id, fecha, fecha)
      .all(),
    database
      .prepare(
        `SELECT datos FROM muestra_predio WHERE predio_id=?
      AND version_fuente=(SELECT version FROM muestra_revision WHERE id=1)`,
      )
      .bind(row.id)
      .first(),
    database
      .prepare(
        'SELECT id,participacion_id,resultado,entregas FROM visita_web WHERE predio_id=? AND fecha=?',
      )
      .bind(row.id, fecha)
      .all(),
    scheduleFor(request, env, row.id),
  ]);
  const { visitas = [], entregas = [] } = JSON.parse(imported?.datos ?? '{}');
  return json({
    codigo: code,
    fecha,
    predio: {
      id: row.id,
      codigo: row.predio_codigo,
      direccion: row.direccion,
      sector: row.sector,
      archivado: Boolean(row.archivado),
    },
    participaciones: part.results.map((p) => {
      const web = recorded.results.find((v) => v.participacion_id === p.id);
      const visit =
        web ?? visitas.find((v) => v.participacion_id === p.id && v.fecha === fecha && !v.anulada);
      const slot = schedule.find((s) => s.participacionId === p.id && s.fecha === fecha);
      return {
        participacionId: p.id,
        servicio: p.nombre,
        codigoPadron: p.codigo_padron,
        establecimiento: null,
        tipo: kinds[p.codigo] ?? null,
        programadoHoy: Boolean(slot),
        horaEstimada: slot?.program.horaEstimada ?? null,
        visitaId: visit?.id ?? null,
        resultado: visit?.resultado ?? null,
        entregas: web
          ? JSON.parse(web.entregas)
          : entregas
              .filter((e) => e.visita_id === visit?.id && !e.anulada)
              .map(({ material, cantidad }) => ({
                material,
                cantidad: cantidad === null ? null : Number(cantidad),
              })),
      };
    }),
  });
}

export async function serveQr(request, env, actor, test) {
  const url = new URL(request.url);
  const get = request.method === 'GET';
  const post = request.method === 'POST';
  const path = url.pathname;
  const match =
    /^\/api\/(?:gestion\/(?:predios\/([^/]+)\/qr|qr\/([^/]+)(\/revocar)?)|bagua-master\/qr\/([^/]+))$/.exec(
      path,
    );
  if (!match) return null;
  if (!test) return fixtureBlocked();
  const [, predio, qr, revoke, publicCode] = match;
  if (post && actor.rol === 'consulta') return forbidden();
  const db = env.GESTION_DB;
  if (get && qr === 'etiquetas' && !revoke) return labels(db, url);
  if (post && qr === 'lote' && !revoke) return issueBatch(request, db, actor);
  if (predio) {
    if (!z.uuid().safeParse(predio).success) return invalid();
    if (get) return codeStatus(db, predio);
    if (post) return issueCode(db, predio, actor);
  } else {
    const parsed = qrInput.safeParse(qr ?? publicCode);
    if (!parsed.success) return invalid();
    if (get && !revoke) return readQr(request, env, parsed.data, actor, Boolean(publicCode));
    if (post && revoke) return replaceCode(request, db, parsed.data, actor);
  }
  return failure(405, 'METHOD_NOT_ALLOWED', 'Método no disponible.');
}
