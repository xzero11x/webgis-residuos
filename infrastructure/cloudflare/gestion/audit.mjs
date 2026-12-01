import { z } from 'zod';
import { failure, json } from './http.mjs';

const pageSize = 40;
const filter = z
  .object({
    accion: z.string().trim().max(100).default(''),
    antes: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|\d{1,12}$/)
      .optional(),
  })
  .strict();

export async function readAudit(database, url, actor) {
  if (actor.rol !== 'administrador')
    return failure(403, 'FORBIDDEN', 'Solo administración puede consultar la auditoría.');
  const query = filter.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success) return failure(400, 'INVALID_INPUT', 'Revisa los filtros de auditoría.');
  const { accion, antes } = query.data;
  const [date, order] = antes?.split('|') ?? [null, null];
  const { results } = await database
    .prepare(
      `
    WITH historial AS (
      SELECT h.id * 2 AS orden, h.accion, h.creado_en, h.usuario_id,
        p.id AS predio_id, p.codigo AS predio_codigo
      FROM historial_predio h JOIN predio p ON p.id=h.predio_id
      UNION ALL
      SELECT h.id * 2 + 1, h.accion, h.creado_en, h.usuario_id, NULL, NULL
      FROM historial_catalogo h
    )
    SELECT orden, accion, historial.creado_en, c.nombre AS responsable, predio_id, predio_codigo
    FROM historial JOIN cuenta c ON c.id=historial.usuario_id
    WHERE (?='' OR accion=?) AND (? IS NULL OR (historial.creado_en, orden) < (?,?))
    ORDER BY historial.creado_en DESC, orden DESC LIMIT ?
  `,
    )
    .bind(accion, accion, date, date, order === null ? null : Number(order), pageSize + 1)
    .all();
  const items = results
    .slice(0, pageSize)
    .map(({ orden, ...entry }) => ({ id: String(orden), ...entry }));
  const last = items.at(-1);
  return json({
    items,
    siguiente: results.length > pageSize ? `${last.creado_en}|${last.id}` : null,
  });
}
