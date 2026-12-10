import { z } from 'zod';
import { failure, json, readInput, testGuard } from './http.mjs';

const fields = z
  .object({
    zona: z.string().trim().min(1).max(120).nullable(),
    habitantes: z.number().int().min(1).max(60).nullable(),
  })
  .strict();
const change = z
  .object({
    servicio: z.enum(['organicos', 'reciclables']),
    antes: fields,
    cambios: fields,
  })
  .strict();

export async function editParticipant(request, db, actor, id) {
  if (actor.rol === 'consulta' || actor.rol === 'operario')
    return failure(403, 'FORBIDDEN', 'Solo el personal de oficina actualiza el padrón.');
  const input = change.safeParse(await readInput(request));
  if (!input.success || !z.uuid().safeParse(id).success)
    return failure(400, 'INVALID_INPUT', 'Revisa los datos de la inscripción.');
  const { servicio, antes, cambios } = input.data;
  const code = `SIM-${servicio.toUpperCase()}`;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const from = `FROM participacion_detalle_web a JOIN predio p ON p.id=a.predio_id
    JOIN catalogo c ON c.id=a.servicio_id AND c.tipo='servicio' AND c.activo=1
    WHERE a.id=? AND c.codigo=?`;
  const current = await db.prepare(`SELECT a.*,p.archivado ${from}`).bind(id, code).first();
  if (!current) return failure(404, 'NOT_FOUND', 'No se encontró la inscripción en el programa.');
  if (current.archivado || current.desde > today || (current.hasta && current.hasta < today))
    return failure(409, 'PARTICIPATION_INACTIVE', 'La inscripción ya no está vigente.');
  const stale = () =>
    failure(
      409,
      'STALE_PARTICIPATION',
      'La inscripción cambió. Cierra el panel y vuelve a abrirlo.',
    );
  if (current.zona !== antes.zona || current.habitantes !== antes.habitantes) return stale();
  if (current.tipo_generador !== 'domiciliario' && cambios.habitantes !== antes.habitantes)
    return failure(400, 'INVALID_GENERATOR', 'Solo una vivienda puede registrar habitantes.');
  if (cambios.zona === antes.zona && cambios.habitantes === antes.habitantes) return json({ id });
  const saved = await db
    .prepare(
      `INSERT INTO ajuste_participacion_web(participacion_id,fuente_revision,predio_id,responsable_id,zona,habitantes,anterior)
     SELECT a.id,a.fuente_revision,p.id,?,?,?,? ${from}
     AND p.archivado=0 AND a.desde<=? AND (a.hasta IS NULL OR a.hasta>=?)
     AND a.fuente_revision=? AND a.zona IS ? AND a.habitantes IS ? AND ${testGuard}
     AND EXISTS(SELECT 1 FROM cuenta WHERE id=? AND activa=1 AND rol NOT IN ('consulta','operario'))
     RETURNING participacion_id AS id`,
    )
    .bind(
      actor.id,
      cambios.zona,
      cambios.habitantes,
      JSON.stringify({ id, ...antes }),
      id,
      code,
      today,
      today,
      current.fuente_revision,
      antes.zona,
      antes.habitantes,
      actor.id,
    )
    .first();
  return saved ? json(saved) : stale();
}
