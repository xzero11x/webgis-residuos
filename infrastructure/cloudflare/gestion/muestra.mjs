import { z } from 'zod';
import { failure, json } from './http.mjs';
import { fieldHistory } from './field.mjs';
import { scheduleFor } from './qr.mjs';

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
    CASE WHEN a.representante_id IS NULL THEN 'Muestra de Bagua'
      WHEN f.participacion_id IS NOT NULL THEN 'Padrón cargado en la presentación'
      ELSE 'Inscripción de ensayo desde Campo' END AS evidencia,
    a.habitantes,a.establecimiento,a.tipo_generador AS tipoGenerador,
    a.tipo_establecimiento AS tipoEstablecimiento,a.zona,
    a.codigo_padron AS codigoPadron
    FROM participacion_detalle_web a JOIN catalogo c ON c.id=a.servicio_id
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

export async function listParticipants(database, url, personal) {
  const parsed = z
    .object({
      servicio: z.enum(['organicos', 'reciclables']),
      q: z.string().trim().max(120).default(''),
    })
    .strict()
    .safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return failure(400, 'INVALID_INPUT', 'Revisa el programa y la búsqueda.');
  const { servicio, q } = parsed.data;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const term = q.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const { results } = await database
    .prepare(
      `WITH elegibles AS (
     SELECT a.id,p.id AS predioId,a.codigo_padron AS codigo,p.direccion,coalesce(a.zona,p.sector) AS sector,
            a.desde,a.hasta,r.nombre AS representante
     FROM participacion_detalle_web a JOIN predio p ON p.id=a.predio_id AND p.archivado=0
     JOIN catalogo c ON c.id=a.servicio_id AND c.activo=1 AND c.codigo=?
     LEFT JOIN persona_web r ON ? AND r.id=a.representante_id
     WHERE a.desde<=? AND (a.hasta IS NULL OR a.hasta>=?)
       AND (instr(p.busqueda,?)>0 OR instr(lower(coalesce(a.codigo_padron,'')),?)>0
         OR instr(lower(coalesce(a.zona,'')),?)>0 OR instr(lower(coalesce(r.nombre,'')),?)>0)
     ORDER BY p.direccion,a.id LIMIT 100
     )
     SELECT a.*, (
       SELECT json_object('fecha',fecha,'resultado',resultado) FROM (
         SELECT v.fecha,v.resultado,1 AS capturada FROM visita_web v WHERE v.participacion_id=a.id
         UNION ALL
         SELECT v.value->>'fecha',v.value->>'resultado',0
         FROM muestra_predio m, json_each(m.datos,'$.visitas') v
         WHERE m.predio_id=a.predioId AND ${current}
           AND v.value->>'participacion_id'=a.id AND v.value->>'anulada'=0
       ) ORDER BY fecha DESC,capturada DESC LIMIT 1
     ) AS ultimaVisita FROM elegibles a ORDER BY a.direccion,a.id`,
    )
    .bind(
      `SIM-${servicio.toUpperCase()}`,
      Number(personal),
      date,
      date,
      term,
      term,
      q.toLowerCase(),
      q.toLowerCase(),
    )
    .all();
  return json({
    items: results.map((row) => ({ ...row, ultimaVisita: JSON.parse(row.ultimaVisita) })),
  });
}

export async function predioOperation(database, id, request, env) {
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
  const [participaciones, schedule] = await Promise.all([
    memberships(database, id),
    scheduleFor(request, env, id),
  ]);
  const horarios = [...new Map(schedule.map(({ program }) => [program.id, program])).values()];
  const { visitas = [], entregas = [] } = JSON.parse(row.datos ?? '{}');
  if (!participaciones.length) return json({ horarios, participaciones: [] });
  const field = await fieldHistory(database, id);
  const kilograms = new Map();
  const materials = new Map();
  for (const e of entregas) {
    if (e.anulada || !e.visita_id) continue;
    const names = materials.get(e.visita_id) ?? [];
    names.push(e.material);
    materials.set(e.visita_id, names);
    if (e.unidad === 'kg')
      kilograms.set(e.visita_id, (kilograms.get(e.visita_id) ?? 0) + Number(e.cantidad));
  }
  return json({
    horarios,
    participaciones: participaciones.map((p) => {
      const captured = field.filter((v) => v.participacion_id === p.id);
      for (const v of captured) {
        kilograms.set(
          v.id,
          v.entregas.reduce((total, e) => total + (e.cantidad ?? 0), 0),
        );
        materials.set(
          v.id,
          v.entregas.map((e) => e.material),
        );
      }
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
        tipoGenerador: p.tipoGenerador,
        tipoEstablecimiento: p.tipoEstablecimiento,
        codigoPadron: p.codigoPadron,
        zona: p.zona,
        visitas: visits.length,
        entregas: visits.filter((v) => v.resultado === 'entrego').length,
        ultimaVisita: visits[0]?.fecha ?? null,
        kg: visits.reduce((total, v) => total + (kilograms.get(v.id) ?? 0), 0),
        recientes: visits.slice(0, 16).map(({ id, fecha, resultado, observaciones }) => ({
          id,
          fecha,
          resultado,
          kg: kilograms.get(id) ?? 0,
          materiales: materials.get(id) ?? [],
          observaciones: observaciones ?? '',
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
              `WITH entries AS (
      SELECT e.value AS detalle, m.predio_id, 0 AS registro_web
      FROM muestra_predio m, json_each(m.datos, ?) e
      WHERE ${current} AND e.value->>'servicio_id'=?
      UNION ALL
      SELECT json_object('id',v.id||'-'||e.key,'fecha',v.fecha,'material',e.value->>'material',
        'cantidad',e.value->>'cantidad','unidad',CASE WHEN e.value->>'cantidad' IS NOT NULL THEN 'kg' END,
        'anulada',json('false')),v.predio_id, 1
      FROM visita_web v,json_each(v.entregas) e WHERE ?='entregas' AND v.servicio_id=?
    )
    SELECT entries.detalle,p.id AS predio_id,p.codigo,p.direccion,p.archivado
    FROM entries JOIN predio p ON p.id=entries.predio_id
    ORDER BY coalesce(detalle->>'fecha',detalle->>'desde') DESC,registro_web DESC,detalle->>'id' LIMIT ? OFFSET ?`,
            )
            .bind(`$.${tipo}`, id, tipo, id, pageSize + 1, (page - 1) * pageSize);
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
