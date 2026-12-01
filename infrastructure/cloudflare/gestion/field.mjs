import { z } from 'zod';
import { failure, json, readInput, testGuard } from './http.mjs';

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
  .refine((v) => (v.resultado === 'entrego') === v.entregas.length > 0)
  .refine((v) => new Set(v.entregas.map(({ material }) => material)).size === v.entregas.length);

export async function addFieldVisit(request, database, actor) {
  if (actor.rol === 'consulta') return failure(403, 'FORBIDDEN', 'Tu perfil es de consulta.');
  const parsed = visit.safeParse(await readInput(request));
  if (!parsed.success)
    return failure(400, 'INVALID_INPUT', 'Revisa el resultado y los materiales.');
  const { clave, participacionId, fecha, resultado, entregas } = parsed.data;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  if (fecha > today)
    return failure(400, 'INVALID_DATE', 'La fecha debe corresponder a un día transcurrido.');
  const serialized = JSON.stringify(entregas);
  const existing = await database
    .prepare('SELECT * FROM visita_web WHERE id=?')
    .bind(clave)
    .first();
  if (existing) {
    return existing.responsable_id === actor.id &&
      existing.participacion_id === participacionId &&
      existing.fecha === fecha &&
      existing.resultado === resultado &&
      existing.entregas === serialized
      ? json({ id: clave })
      : failure(409, 'IDEMPOTENCY_CONFLICT', 'La clave ya corresponde a otra visita.');
  }
  const source = await database
    .prepare(
      `
    SELECT p.id AS predio_id, p.archivado, c.id AS servicio_id, c.codigo
    FROM muestra_predio m JOIN predio p ON p.id=m.predio_id, json_each(m.datos,'$.participaciones') a
    JOIN catalogo c ON c.id=json_extract(a.value,'$.servicio_id') AND c.tipo='servicio' AND c.activo=1
    WHERE m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)
      AND json_extract(a.value,'$.id')=? AND json_extract(a.value,'$.desde')<=?
      AND (json_extract(a.value,'$.hasta') IS NULL OR json_extract(a.value,'$.hasta')>=?)
      AND NOT EXISTS (SELECT 1 FROM json_each(m.datos,'$.visitas') v
        WHERE json_extract(v.value,'$.participacion_id')=? AND json_extract(v.value,'$.fecha')=?
          AND json_extract(v.value,'$.anulada')=0)
  `,
    )
    .bind(participacionId, fecha, fecha, participacionId, fecha)
    .first();
  if (!source || source.archivado || !Object.hasOwn(allowedMaterials, source.codigo))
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
    INSERT INTO visita_web(id,participacion_id,predio_id,servicio_id,fecha,resultado,entregas,responsable_id)
    SELECT ?,?,?,?,?,?,?,? WHERE ${testGuard}
      AND EXISTS(SELECT 1 FROM predio WHERE id=? AND archivado=0)
      AND EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol<>'consulta')
    ON CONFLICT DO NOTHING RETURNING id
  `,
    )
    .bind(
      clave,
      participacionId,
      source.predio_id,
      source.servicio_id,
      fecha,
      resultado,
      serialized,
      actor.id,
      source.predio_id,
      actor.id,
    )
    .first();
  return saved
    ? json(saved, 201)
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
  return json({
    ...snapshot,
    participantes: snapshot.participantes.map((p) => {
      const saved = visits.get(p.participacionId);
      return saved ? { ...p, resultado: saved.resultado, entregas: JSON.parse(saved.entregas) } : p;
    }),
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
