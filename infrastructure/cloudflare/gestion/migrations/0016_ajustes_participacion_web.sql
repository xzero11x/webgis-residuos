CREATE TABLE ajuste_participacion_web (
  id INTEGER PRIMARY KEY,
  participacion_id TEXT NOT NULL,
  fuente_revision TEXT NOT NULL,
  predio_id TEXT NOT NULL REFERENCES predio(id),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  zona TEXT CHECK (zona IS NULL OR length(trim(zona)) BETWEEN 1 AND 120),
  habitantes INTEGER CHECK (habitantes IS NULL OR habitantes BETWEEN 1 AND 60),
  anterior TEXT NOT NULL CHECK (json_valid(anterior))
) STRICT;
CREATE INDEX ajuste_participacion_vigente ON ajuste_participacion_web(participacion_id, fuente_revision, id DESC);

CREATE VIEW participacion_detalle_web AS
WITH origen AS (
  SELECT a.*, coalesce(f.lote_id,e.id,'muestra:'||m.version) AS fuente_revision,
    coalesce(f.tipo,e.tipo) AS tipo_generador,
    coalesce(f.establecimiento,e.establecimiento) AS establecimiento,
    coalesce(f.tipo_establecimiento,e.tipo_establecimiento) AS tipo_establecimiento,
    coalesce(f.habitantes,e.habitantes) AS habitantes_originales,
    f.zona AS zona_original
  FROM participacion_web_actual a
  LEFT JOIN padron_membresia_vigente f ON f.participacion_id=a.id
  LEFT JOIN empadronamiento_web e ON e.id=a.id AND f.participacion_id IS NULL
  LEFT JOIN muestra_revision m ON m.id=1
)
SELECT o.*,
  CASE WHEN x.id IS NULL THEN o.zona_original ELSE x.zona END AS zona,
  CASE WHEN x.id IS NULL THEN o.habitantes_originales ELSE x.habitantes END AS habitantes
FROM origen o LEFT JOIN ajuste_participacion_web x ON x.id=(
  SELECT max(id) FROM ajuste_participacion_web WHERE participacion_id=o.id AND fuente_revision=o.fuente_revision
);

CREATE TRIGGER ajuste_participacion_historial AFTER INSERT ON ajuste_participacion_web BEGIN
  UPDATE padron_control_web SET version=version+1 WHERE id=1;
  INSERT INTO historial_predio(predio_id,usuario_id,accion,anterior,nuevo)
  VALUES(NEW.predio_id,NEW.responsable_id,'participacion.actualizada',NEW.anterior,
    json_object('id',NEW.participacion_id,'zona',NEW.zona,'habitantes',NEW.habitantes));
END;
