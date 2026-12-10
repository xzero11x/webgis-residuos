ALTER TABLE bagua_master.ruta_programacion
  ADD COLUMN vigente_desde date,
  DROP CONSTRAINT ruta_programacion_check,
  ADD CONSTRAINT ruta_programacion_turno_valido
    CHECK (hora_fin > hora_inicio OR (hora_fin = '00:00'::time AND hora_inicio > hora_fin));

CREATE OR REPLACE FUNCTION bagua_master.programacion_en(fecha date)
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
  WHERE g.vigente AND (g.vigente_desde IS NULL OR g.vigente_desde <= fecha);
$$;
