import { failure, json } from './http.mjs';
import { z } from 'zod';

const services = "'SIM-ORGANICOS','SIM-RECICLABLES'";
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
const dataCte = `WITH periodo(desde,hasta) AS (VALUES (?,?)),
  programas AS (SELECT id,codigo,nombre,activo FROM catalogo WHERE tipo='servicio' AND codigo IN (${services})),
  muestra AS MATERIALIZED (
    SELECT m.predio_id,m.datos FROM muestra_predio m
    WHERE m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)
  ),
  visitas AS MATERIALIZED (
    SELECT v.id,v.participacion_id,v.predio_id,v.servicio_id,v.fecha,v.resultado,v.origen,
      p.sector,v.entregas FROM visita_web v JOIN predio p ON p.id=v.predio_id
      JOIN programas c ON c.id=v.servicio_id,periodo
    WHERE v.fecha BETWEEN periodo.desde AND periodo.hasta
    UNION ALL
    SELECT v.value->>'id',v.value->>'participacion_id',m.predio_id,v.value->>'servicio_id',
      v.value->>'fecha',v.value->>'resultado',v.value->>'origen',v.value->>'sector',NULL
    FROM muestra m, json_each(m.datos,'$.visitas') v,periodo
    WHERE v.value->>'anulada'=0 AND (v.value->>'fecha') BETWEEN periodo.desde AND periodo.hasta
      AND (v.value->>'servicio_id') IN (SELECT id FROM programas)
      AND NOT EXISTS(SELECT 1 FROM visita_web w
        WHERE w.participacion_id=v.value->>'participacion_id' AND w.fecha=v.value->>'fecha')
  ),
  entregas AS MATERIALIZED (
    SELECT v.id AS visita_id,v.servicio_id,v.fecha,e.value->>'material' AS material,
      e.value->>'cantidad' AS cantidad,e.value->>'cantidad' AS kg
    FROM visitas v, json_each(v.entregas) e
    UNION ALL
    SELECT e.value->>'visita_id',e.value->>'servicio_id',e.value->>'fecha',e.value->>'material',e.value->>'cantidad',
      CASE WHEN e.value->>'unidad'='kg' THEN e.value->>'cantidad' END
    FROM muestra m,json_each(m.datos,'$.entregas') e,periodo
    WHERE e.value->>'anulada'=0 AND (e.value->>'fecha') BETWEEN periodo.desde AND periodo.hasta
      AND (e.value->>'servicio_id') IN (SELECT id FROM programas)
      AND ((e.value->>'visita_id') IS NULL OR EXISTS(SELECT 1 FROM visitas v WHERE v.id=e.value->>'visita_id'))
  )`;

export async function operationalResults(database) {
  const hasta = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const start = new Date(`${hasta.slice(0, 7)}-01T12:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 5);
  const desde = start.toISOString().slice(0, 10);
  const query = (select) => database.prepare(`${dataCte}\n${select}`).bind(desde, hasta);
  const [service, month, sectors, materials] = await database.batch([
    query(`SELECT c.codigo,c.nombre,
      (SELECT count(DISTINCT a.predio_id) FROM participacion_web_actual a
        JOIN predio p ON p.id=a.predio_id AND p.archivado=0,periodo WHERE a.servicio_id=c.id
        AND c.activo=1 AND a.desde<=periodo.hasta AND (a.hasta IS NULL OR a.hasta>=periodo.hasta)) AS inscritos,
      count(v.id) AS visitas, total(v.resultado='entrego') AS conEntrega,
      total(v.resultado='ausente') AS ausentes,total(v.origen='qr') AS porQr,
      count(DISTINCT CASE WHEN v.resultado='entrego' THEN v.predio_id END) AS hogaresConEntrega,
      (SELECT total(e.kg) FROM entregas e WHERE e.servicio_id=c.id) AS kg
    FROM programas c LEFT JOIN visitas v ON v.servicio_id=c.id GROUP BY c.id ORDER BY c.codigo`),
    query(`, eventos AS (
      SELECT substr(fecha,1,7) AS mes,servicio_id,1 AS n,(resultado='entrego') AS entrego,0 AS kg FROM visitas
      UNION ALL SELECT substr(fecha,1,7),servicio_id,0,0,coalesce(kg,0) FROM entregas
    )
    SELECT e.mes,c.codigo,sum(e.n) AS visitas,sum(e.entrego) AS conEntrega,sum(e.kg) AS kg
    FROM eventos e JOIN programas c ON c.id=e.servicio_id GROUP BY e.mes,c.codigo ORDER BY e.mes,c.codigo`),
    query(`SELECT coalesce(v.sector,'Sin sector') AS sector,c.codigo,
      count(DISTINCT v.predio_id) AS participantes,count(*) AS visitas,sum(v.resultado='entrego') AS conEntrega
      FROM visitas v JOIN programas c ON c.id=v.servicio_id GROUP BY coalesce(v.sector,'Sin sector'),c.codigo`),
    query(`SELECT material,count(*) AS entregas,count(cantidad) AS medidas,total(kg) AS kg
      FROM entregas WHERE visita_id IS NOT NULL AND material IS NOT NULL GROUP BY material ORDER BY kg DESC,material`),
  ]);
  return json({
    periodo: { desde, hasta },
    servicios: service.results,
    meses: month.results,
    sectores: sectors.results,
    materiales: materials.results,
    valorizacion: [],
    valorizacionMeses: [],
  });
}

export async function resultVisits(database, url) {
  const parsed = visitFilter.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success || parsed.data.desde > parsed.data.hasta)
    return failure(400, 'INVALID_INPUT', 'Revisa los filtros de visitas.');
  const { servicio, desde, hasta, sector = null, resultado = null, page } = parsed.data;
  const { results } = await database
    .prepare(
      `${dataCte}
    SELECT v.id,v.fecha,v.resultado,p.id AS predioId,p.codigo,p.direccion,v.sector,
      (SELECT codigo_padron FROM participacion_web_actual a WHERE a.id=v.participacion_id LIMIT 1) AS codigoPadron,
      (SELECT total(kg) FROM entregas e WHERE e.visita_id=v.id) AS kg
    FROM visitas v JOIN programas c ON c.id=v.servicio_id JOIN predio p ON p.id=v.predio_id
    WHERE c.codigo=? AND (? IS NULL OR coalesce(v.sector,'Sin sector')=?) AND (? IS NULL OR v.resultado=?)
    ORDER BY v.fecha DESC,p.codigo,v.id LIMIT 51 OFFSET ?`,
    )
    .bind(desde, hasta, servicio, sector, sector, resultado, resultado, (page - 1) * 50)
    .all();
  return json({ items: results.slice(0, 50), siguiente: results.length > 50 });
}
