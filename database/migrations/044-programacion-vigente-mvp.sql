ALTER TABLE bagua_master.ruta_programacion_cambio
  ADD COLUMN hasta date,
  ADD COLUMN revisar_vigencia boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT programacion_periodo_valido CHECK (hasta IS NULL OR hasta >= desde);

CREATE INDEX ruta_programacion_cambio_vigencia
  ON bagua_master.ruta_programacion_cambio (programacion_id, desde DESC, creado_en DESC)
  WHERE revisar_vigencia;

CREATE FUNCTION bagua_master.programacion_en(fecha date)
RETURNS SETOF bagua_master.ruta_programacion
LANGUAGE sql STABLE AS $$
  SELECT (jsonb_populate_record(g, coalesce(c.nuevo, '{}'::jsonb))).*
  FROM bagua_master.ruta_programacion g
  LEFT JOIN LATERAL (
    SELECT h.nuevo FROM bagua_master.ruta_programacion_cambio h
    WHERE h.programacion_id = g.id AND h.revisar_vigencia
      AND h.desde <= fecha AND (h.hasta IS NULL OR h.hasta >= fecha)
    ORDER BY (h.hasta IS NOT NULL) DESC, h.desde DESC, h.creado_en DESC, h.id DESC
    LIMIT 1
  ) c ON true
  WHERE g.vigente;
$$;

CREATE FUNCTION bagua_master.programacion_suspendida(programa text, fecha date)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM bagua_master.aviso_servicio a
    WHERE a.tipo = 'suspension' AND NOT a.retirado AND fecha BETWEEN a.desde AND a.hasta
      AND (cardinality(a.programaciones) = 0 OR programa = ANY(a.programaciones))
  );
$$;
