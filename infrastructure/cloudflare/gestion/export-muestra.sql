BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '20s';
-- Los filtros de procedencia subestiman la cardinalidad de los CTE en algunas copias.
SET LOCAL enable_nestloop = off;

-- Solo la simulación generada por scripts/bagua-master/simular_operacion.py.
-- Las columnas libres, documentos, personas, cuentas y códigos QR quedan en PostgreSQL.
WITH predios AS MATERIALIZED (
  SELECT p.id, p.codigo, p.direccion, p.sector, p.uso, p.ubicacion, p.estado_ubicacion, p.archivado
  FROM gestion.predio p JOIN gestion.fuente f ON f.id=p.fuente_id
  WHERE f.sintetica AND f.codigo='SINTETICO-LOCAL-V1' AND p.codigo ~ '^BG-[0-9]{5}$'
    AND p.observaciones='Simulación realista Bagua v1 · datos sintéticos para demostración; no es información municipal.'
), servicios AS MATERIALIZED (
  SELECT id,codigo,nombre,activo FROM gestion.servicio WHERE sintetico
    AND codigo IN ('SIM-CONVENCIONAL','SIM-COMERCIAL','SIM-ORGANICOS','SIM-RECICLABLES')
), asignaciones AS MATERIALIZED (
  SELECT a.predio_id,a.id,a.servicio_id,a.desde,a.hasta,a.estado,s.nombre
  FROM gestion.asignacion a JOIN predios p ON p.id=a.predio_id JOIN servicios s ON s.id=a.servicio_id
  WHERE a.evidencia LIKE 'Simulación realista Bagua v1 · datos sintéticos para demostración; no es información municipal. Ruta %'
), participaciones AS MATERIALIZED (
  SELECT a.predio_id,a.id,a.servicio_id,a.desde,a.hasta,a.codigo_padron,s.nombre
  FROM gestion.participacion a JOIN predios p ON p.id=a.predio_id JOIN servicios s ON s.id=a.servicio_id
  WHERE a.evidencia='Simulación realista Bagua v1 · datos sintéticos para demostración; no es información municipal.'
), entregas AS MATERIALIZED (
  SELECT a.predio_id,e.id,a.servicio_id,e.fecha,e.material,e.cantidad::text,e.unidad,e.anulada,
    e.version,e.visita_id,a.nombre AS servicio
  FROM gestion.entrega e JOIN participaciones a ON a.id=e.participacion_id
  JOIN gestion.usuario u ON u.id=e.responsable_id AND u.password_hash='!simulado-sin-acceso'
), visitas AS MATERIALIZED (
  SELECT a.predio_id, v.id, v.fecha, v.resultado, v.origen, v.anulada, a.servicio_id,
    a.id AS participacion_id, pa.zona AS sector
  FROM gestion.visita v JOIN participaciones a ON a.id=v.participacion_id
  JOIN gestion.participacion pa ON pa.id=a.id
  JOIN gestion.usuario u ON u.id=v.responsable_id AND u.password_hash='!simulado-sin-acceso'
), a_por_predio AS (
  SELECT predio_id, jsonb_agg(to_jsonb(a)-'predio_id' ORDER BY desde DESC,id) AS filas
  FROM asignaciones a GROUP BY predio_id
), p_por_predio AS (
  SELECT predio_id, jsonb_agg(to_jsonb(a)-'predio_id' ORDER BY desde DESC,id) AS filas
  FROM participaciones a GROUP BY predio_id
), e_por_predio AS (
  SELECT predio_id, jsonb_agg(to_jsonb(e)-'predio_id' ORDER BY fecha DESC,id) AS filas
  FROM entregas e GROUP BY predio_id
), v_por_predio AS (
  SELECT predio_id, jsonb_agg(to_jsonb(v)-'predio_id' ORDER BY fecha DESC,id) AS filas
  FROM visitas v GROUP BY predio_id
)
SELECT jsonb_build_object(
  'servicios',(SELECT coalesce(jsonb_agg(s ORDER BY s.codigo),'[]') FROM servicios s),
  'predios',(SELECT coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('datos',jsonb_build_object(
    'asignaciones',coalesce(a.filas,'[]'), 'participaciones',coalesce(q.filas,'[]'),
    'entregas',coalesce(e.filas,'[]'), 'visitas',coalesce(v.filas,'[]')
  )) ORDER BY p.codigo),'[]') FROM predios p LEFT JOIN a_por_predio a ON a.predio_id=p.id
    LEFT JOIN p_por_predio q ON q.predio_id=p.id LEFT JOIN e_por_predio e ON e.predio_id=p.id
    LEFT JOIN v_por_predio v ON v.predio_id=p.id)
);

COMMIT;
