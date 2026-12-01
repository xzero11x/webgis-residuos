import { z } from 'zod';
import { isValidCode, normalizeCode } from '../../../backend/src/shared/codigo-qr.ts';
import { failure, json, readInput, testGuard } from './http.mjs';
import { activeNotices, matchesNotice } from './notices.mjs';

const allowedMaterials = {
  'SIM-ORGANICOS': ['Residuos orgánicos'],
  'SIM-RECICLABLES': [
    'Papel y cartón',
    'Plástico PET',
    'Plástico rígido',
    'Vidrio',
    'Metales',
    'Tetra Pak',
  ],
};
const visit = z
  .object({
    clave: z.uuid(),
    participacionId: z.uuid(),
    fecha: z.iso.date(),
    resultado: z.enum(['entrego', 'no_entrego', 'ausente']),
    origen: z.enum(['lista', 'qr', 'codigo']).default('lista'),
    codigoQr: z.string().max(12).transform(normalizeCode).refine(isValidCode).optional(),
    observaciones: z.string().trim().max(500).default(''),
    entregas: z
      .array(
        z
          .object({
            material: z.string().max(80),
            cantidad: z.number().positive().max(2000).nullable(),
          })
          .strict(),
      )
      .max(6),
  })
  .strict()
  .refine((v) => (v.origen !== 'lista') === Boolean(v.codigoQr))
  .refine((v) => (v.resultado === 'entrego') === v.entregas.length > 0)
  .refine((v) => new Set(v.entregas.map(({ material }) => material)).size === v.entregas.length);

const eligible = `FROM participacion_web_actual a
  JOIN predio p ON p.id=a.predio_id AND p.archivado=0
  JOIN catalogo c ON c.id=a.servicio_id AND c.tipo='servicio' AND c.activo=1
  WHERE a.id=? AND a.desde<=? AND (a.hasta IS NULL OR a.hasta>=?)
    AND NOT EXISTS (SELECT 1 FROM muestra_predio m, json_each(m.datos,'$.visitas') v
      WHERE m.predio_id=p.id AND m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)
        AND json_extract(v.value,'$.participacion_id')=a.id AND json_extract(v.value,'$.fecha')=?
        AND json_extract(v.value,'$.anulada')=0)`;

export async function addFieldVisit(request, database, actor) {
  if (actor.rol === 'consulta') return failure(403, 'FORBIDDEN', 'Tu perfil es de consulta.');
  const parsed = visit.safeParse(await readInput(request));
  if (!parsed.success)
    return failure(400, 'INVALID_INPUT', 'Revisa el resultado y los materiales.');
  const {
    clave,
    participacionId,
    fecha,
    resultado,
    entregas,
    origen,
    codigoQr = null,
    observaciones,
  } = parsed.data;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  if (fecha > today)
    return failure(400, 'INVALID_DATE', 'La fecha debe corresponder a un día transcurrido.');
  const serialized = JSON.stringify(entregas);
  const prior = () => database.prepare('SELECT * FROM visita_web WHERE id=?').bind(clave).first();
  const sameVisit = (existing) =>
    existing.responsable_id === actor.id &&
    existing.participacion_id === participacionId &&
    existing.fecha === fecha &&
    existing.resultado === resultado &&
    existing.entregas === serialized &&
    existing.origen === origen &&
    existing.qr_codigo === codigoQr &&
    existing.observaciones === observaciones
      ? json({ id: clave })
      : failure(409, 'IDEMPOTENCY_CONFLICT', 'La clave ya corresponde a otra visita.');
  const existing = await prior();
  if (existing) return sameVisit(existing);
  const source = await database
    .prepare(`SELECT p.id AS predio_id, c.id AS servicio_id, c.codigo ${eligible}`)
    .bind(participacionId, fecha, fecha, fecha)
    .first();
  if (!source || !Object.hasOwn(allowedMaterials, source.codigo))
    return failure(
      409,
      'VISIT_CONFLICT',
      'El predio no está disponible o ya tiene una visita en esa fecha.',
    );
  if (entregas.some(({ material }) => !allowedMaterials[source.codigo].includes(material)))
    return failure(400, 'INVALID_MATERIAL', 'El material no corresponde al servicio.');
  const saved = await database
    .prepare(
      `
    INSERT INTO visita_web(id,participacion_id,predio_id,servicio_id,fecha,resultado,entregas,responsable_id,origen,qr_codigo,observaciones)
    SELECT ?,a.id,p.id,c.id,?,?,?,?,?,?,? ${eligible}
      AND c.id=? AND p.id=? AND ${testGuard}
      AND EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')
      AND (? IS NULL OR EXISTS(SELECT 1 FROM codigo_qr_web WHERE codigo=? AND predio_id=p.id AND revocado_en IS NULL))
    ON CONFLICT DO NOTHING RETURNING id
  `,
    )
    .bind(
      clave,
      fecha,
      resultado,
      serialized,
      actor.id,
      origen,
      codigoQr,
      observaciones,
      participacionId,
      fecha,
      fecha,
      fecha,
      source.servicio_id,
      source.predio_id,
      actor.id,
      codigoQr,
      codigoQr,
    )
    .first();
  if (saved) return json(saved, 201);
  const parallel = await prior();
  return parallel
    ? sameVisit(parallel)
    : failure(409, 'VISIT_CONFLICT', 'La visita ya fue registrada o el acceso cambió.');
}

export async function fieldSnapshot(file, database) {
  if (!file.ok) return file;
  const snapshot = await file.json();
  const { results } = await database
    .prepare('SELECT participacion_id,resultado,entregas FROM visita_web WHERE fecha=?')
    .bind(snapshot.fecha)
    .all();
  const visits = new Map(results.map((v) => [v.participacion_id, v]));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const notices = await activeNotices(database, today);
  return json({
    ...snapshot,
    avisos: notices.filter(
      (a) => !a.programaciones.length || snapshot.programas?.some((p) => matchesNotice(a, p.id)),
    ),
    participantes: snapshot.participantes.map((p) => {
      const saved = visits.get(p.participacionId);
      return saved ? { ...p, resultado: saved.resultado, entregas: JSON.parse(saved.entregas) } : p;
    }),
  });
}

export async function fieldRegister(database, kind) {
  const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const { results } = await database
    .prepare(
      `
    SELECT a.id AS participacionId,p.id AS predioId,p.codigo AS predioCodigo,p.direccion,p.sector,
      coalesce(web.resultado, (SELECT value->>'resultado' FROM json_each(m.datos,'$.visitas')
        WHERE value->>'participacion_id'=a.id AND value->>'fecha'=? AND value->>'anulada'=0 LIMIT 1)) AS resultado
    FROM participacion_web_actual a JOIN predio p ON p.id=a.predio_id AND p.archivado=0
    JOIN catalogo c ON c.id=a.servicio_id AND c.activo=1
    LEFT JOIN muestra_predio m ON m.predio_id=p.id AND m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)
    LEFT JOIN visita_web web ON web.participacion_id=a.id AND web.fecha=?
    WHERE c.codigo=? AND a.desde<=? AND (a.hasta IS NULL OR a.hasta>=?) ORDER BY p.sector,p.direccion,p.id
  `,
    )
    .bind(fecha, fecha, `SIM-${kind.toUpperCase()}`, fecha, fecha)
    .all();
  return json({
    fecha,
    programas: [],
    avisos: (await activeNotices(database, fecha)).filter((a) => !a.programaciones.length),
    participantes: results.map((p) => ({ ...p, horaEstimada: null, historial: [] })),
  });
}

export async function fieldHistory(database, id) {
  const { results } = await database
    .prepare(
      `SELECT v.*, c.nombre AS servicio
    FROM visita_web v JOIN catalogo c ON c.id=v.servicio_id WHERE predio_id=? ORDER BY fecha DESC,id`,
    )
    .bind(id)
    .all();
  return results.map(({ entregas, ...v }) => ({ ...v, entregas: JSON.parse(entregas) }));
}
