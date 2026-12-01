import { z } from 'zod';
import { failure, json } from './http.mjs';
import { fieldHistory } from './field.mjs';

const pageSize = 25;
const current = 'm.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)';
const filter = z
  .object({
    tipo: z
      .enum(['asignaciones', 'participaciones', 'entregas', 'unidades'])
      .default('asignaciones'),
    page: z.coerce.number().int().min(1).max(100000).default(1),
  })
  .strict();

async function memberships(database, id) {
  const { results } = await database
    .prepare(
      `SELECT a.id,a.servicio_id,a.desde,a.hasta,c.nombre,c.codigo AS servicioCodigo,
    CASE WHEN a.representante_id IS NULL THEN 'Muestra de Bagua' ELSE 'Padrón cargado en la presentación' END AS evidencia,
    f.habitantes,f.establecimiento
    FROM participacion_web_actual a JOIN catalogo c ON c.id=a.servicio_id
    LEFT JOIN padron_membresia_vigente f ON f.participacion_id=a.id
    WHERE a.predio_id=? ORDER BY a.desde DESC,a.id`,
    )
    .bind(id)
    .all();
  return results;
}

export async function predioActivity(database, id) {
  const [record, participaciones] = await Promise.all([
    database
      .prepare(`SELECT datos FROM muestra_predio m WHERE predio_id=? AND ${current}`)
      .bind(id)
      .first(),
    memberships(database, id),
  ]);
  const { asignaciones = [], entregas = [] } = JSON.parse(record?.datos ?? '{}');
  return { asignaciones, participaciones, entregas };
}

export async function predioOperation(database, id) {
  if (!z.uuid().safeParse(id).success)
    return failure(400, 'INVALID_INPUT', 'Identificador de predio no válido.');
  const row = await database
    .prepare(
      `
    SELECT m.datos FROM predio p LEFT JOIN muestra_predio m ON m.predio_id=p.id AND ${current} WHERE p.id=?
  `,
    )
    .bind(id)
    .first();
  if (!row) return failure(404, 'NOT_FOUND', 'Predio no encontrado.');
  const participaciones = await memberships(database, id);
  const { visitas = [], entregas = [] } = JSON.parse(row.datos ?? '{}');
  if (!participaciones.length) return json({ horarios: [], participaciones: [] });
  const field = await fieldHistory(database, id);
  const kilograms = new Map();
  for (const e of entregas) {
    if (!e.anulada && e.unidad === 'kg' && e.visita_id)
      kilograms.set(e.visita_id, (kilograms.get(e.visita_id) ?? 0) + Number(e.cantidad));
  }
  return json({
    horarios: [],
    participaciones: participaciones.map((p) => {
      const captured = field.filter((v) => v.participacion_id === p.id);
      for (const v of captured)
        kilograms.set(
          v.id,
          v.entregas.reduce((total, e) => total + (e.cantidad ?? 0), 0),
        );
      const days = new Set(captured.map(({ fecha }) => fecha));
      const visits = [
        ...captured,
        ...visitas.filter((v) => v.participacion_id === p.id && !v.anulada && !days.has(v.fecha)),
      ].sort((a, b) => b.fecha.localeCompare(a.fecha));
      return {
        id: p.id,
        servicio: p.nombre,
        servicioCodigo: p.servicioCodigo,
        desde: p.desde,
        hasta: p.hasta,
        habitantes: p.habitantes,
        establecimiento: p.establecimiento,
        visitas: visits.length,
        entregas: visits.filter((v) => v.resultado === 'entrego').length,
        ultimaVisita: visits[0]?.fecha ?? null,
        kg: visits.reduce((total, v) => total + (kilograms.get(v.id) ?? 0), 0),
        recientes: visits.slice(0, 16).map(({ id, fecha, resultado }) => ({
          id,
          fecha,
          resultado,
          kg: kilograms.get(id) ?? 0,
        })),
      };
    }),
  });
}

export async function serviceActivity(database, url, id) {
  const validated = filter.safeParse(Object.fromEntries(url.searchParams));
  if (!z.uuid().safeParse(id).success || !validated.success)
    return failure(400, 'INVALID_INPUT', 'Revisa el servicio y los filtros.');
  const { tipo, page } = validated.data;
  const service = await database
    .prepare("SELECT id,codigo,nombre,activo FROM catalogo WHERE tipo='servicio' AND id=?")
    .bind(id)
    .first();
  if (!service) return failure(404, 'NOT_FOUND', 'Servicio no encontrado.');
  const source =
    tipo === 'unidades'
      ? database
          .prepare(
            `
    SELECT json_object('id',r.id,'desde',r.desde,'hasta',r.hasta,'estado',r.estado,
      'unidad_id',u.id,'unidad_codigo',u.codigo,'unidad_nombre',u.nombre,'unidad_activa',json(iif(u.activa=1,'true','false'))) AS detalle,
      p.id AS predio_id,p.codigo,p.direccion,p.archivado
    FROM relacion_unidad_web r JOIN unidad_web u ON u.id=r.unidad_id JOIN predio p ON p.id=u.predio_id
    WHERE r.servicio_id=? ORDER BY r.desde DESC,r.id LIMIT ? OFFSET ?
  `,
          )
          .bind(id, pageSize + 1, (page - 1) * pageSize)
      : tipo === 'participaciones'
        ? database
            .prepare(
              `
    SELECT json_object('id',a.id,'desde',a.desde,'hasta',a.hasta,'codigoPadron',a.codigo_padron) AS detalle,
      p.id AS predio_id,p.codigo,p.direccion,p.archivado
    FROM participacion_web_actual a JOIN predio p ON p.id=a.predio_id
    WHERE a.servicio_id=? ORDER BY a.desde DESC,a.id LIMIT ? OFFSET ?
  `,
            )
            .bind(id, pageSize + 1, (page - 1) * pageSize)
        : database
            .prepare(
              `
    SELECT e.value AS detalle, p.id AS predio_id, p.codigo, p.direccion, p.archivado
    FROM muestra_predio m JOIN predio p ON p.id=m.predio_id, json_each(m.datos, ?) e
    WHERE ${current} AND json_extract(e.value,'$.servicio_id')=?
    ORDER BY coalesce(json_extract(e.value,'$.fecha'),json_extract(e.value,'$.desde')) DESC,
             json_extract(e.value,'$.id') LIMIT ? OFFSET ?
  `,
            )
            .bind(`$.${tipo}`, id, pageSize + 1, (page - 1) * pageSize);
  const { results } = await source.all();
  return json({
    servicio: { ...service, activo: Boolean(service.activo), sintetico: true },
    tipo,
    page,
    pageSize,
    hayMas: results.length > pageSize,
    items: results.slice(0, pageSize).map(({ detalle, archivado, ...property }) => ({
      ...JSON.parse(detalle),
      ...property,
      archivado: Boolean(archivado),
    })),
  });
}

const visitFilter = z
  .object({
    servicio: z.enum(['SIM-ORGANICOS', 'SIM-RECICLABLES']),
    desde: z.iso.date(),
    hasta: z.iso.date(),
    sector: z.string().max(80).optional(),
    resultado: z.enum(['entrego', 'ausente', 'no_entrego']).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();

export async function resultVisits(database, url) {
  const parsed = visitFilter.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success || parsed.data.desde > parsed.data.hasta)
    return failure(400, 'INVALID_INPUT', 'Revisa los filtros de visitas.');
  const { servicio, desde, hasta, sector, resultado, page } = parsed.data;
  const { results } = await database
    .prepare(
      `
    SELECT json_extract(v.value,'$.id') AS id, json_extract(v.value,'$.fecha') AS fecha,
      json_extract(v.value,'$.resultado') AS resultado, p.id AS predioId, p.codigo, p.direccion,
      json_extract(v.value,'$.sector') AS sector, p.codigo AS codigoPadron,
      coalesce((SELECT sum(json_extract(e.value,'$.cantidad')) FROM json_each(m.datos,'$.entregas') e
        WHERE json_extract(e.value,'$.visita_id')=json_extract(v.value,'$.id')
          AND json_extract(e.value,'$.anulada')=0 AND json_extract(e.value,'$.unidad')='kg'),0) AS kg
    FROM muestra_predio m JOIN predio p ON p.id=m.predio_id, json_each(m.datos,'$.visitas') v
    WHERE ${current} AND json_extract(v.value,'$.servicio_id')=(SELECT id FROM catalogo WHERE tipo='servicio' AND codigo=?)
      AND json_extract(v.value,'$.anulada')=0 AND fecha BETWEEN ? AND ?
      AND (? IS NULL OR coalesce(json_extract(v.value,'$.sector'),'Sin sector')=?)
      AND (? IS NULL OR resultado=?)
    ORDER BY fecha DESC,p.codigo,id LIMIT 51 OFFSET ?
  `,
    )
    .bind(
      servicio,
      desde,
      hasta,
      sector ?? null,
      sector ?? null,
      resultado ?? null,
      resultado ?? null,
      (page - 1) * 50,
    )
    .all();
  return json({ items: results.slice(0, 50), siguiente: results.length > 50 });
}
