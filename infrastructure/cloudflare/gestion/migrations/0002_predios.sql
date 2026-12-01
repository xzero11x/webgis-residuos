CREATE TABLE predio (
  id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  direccion TEXT NOT NULL,
  sector TEXT,
  uso TEXT,
  observaciones TEXT NOT NULL DEFAULT '',
  busqueda TEXT NOT NULL,
  ubicacion TEXT CHECK (ubicacion IS NULL OR (
    json_valid(ubicacion) AND json_extract(ubicacion, '$.type') = 'Point'
    AND json_array_length(ubicacion, '$.coordinates') = 2
    AND json_type(ubicacion, '$.coordinates[0]') IN ('integer', 'real')
    AND json_type(ubicacion, '$.coordinates[1]') IN ('integer', 'real')
    AND json_extract(ubicacion, '$.coordinates[0]') BETWEEN -180 AND 180
    AND json_extract(ubicacion, '$.coordinates[1]') BETWEEN -90 AND 90
  ) IS TRUE),
  estado_ubicacion TEXT NOT NULL,
  evidencia_ubicacion TEXT NOT NULL,
  archivado INTEGER NOT NULL DEFAULT 0 CHECK (archivado IN (0, 1)),
  motivo_archivo TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((ubicacion IS NULL AND estado_ubicacion IN ('pendiente', 'conflictiva'))
      OR (ubicacion IS NOT NULL AND estado_ubicacion IN ('aproximada', 'verificada')
          AND length(trim(evidencia_ubicacion)) > 0))
) STRICT;
CREATE INDEX predio_estado_codigo ON predio (archivado, estado_ubicacion, codigo);

CREATE TABLE historial_predio (
  id INTEGER PRIMARY KEY,
  predio_id TEXT NOT NULL REFERENCES predio(id),
  usuario_id TEXT NOT NULL REFERENCES cuenta(id),
  accion TEXT NOT NULL,
  anterior TEXT,
  nuevo TEXT NOT NULL,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX historial_predio_orden ON historial_predio (predio_id, id DESC);

CREATE TRIGGER registrar_alta_predio AFTER INSERT ON predio BEGIN
  INSERT INTO historial_predio(predio_id, usuario_id, accion, nuevo)
  VALUES(new.id, new.responsable_id, 'predio.creado',
    json_object('codigo', new.codigo, 'direccion', new.direccion, 'sector', new.sector,
      'uso', new.uso, 'observaciones', new.observaciones, 'ubicacion', json(new.ubicacion),
      'estado_ubicacion', new.estado_ubicacion, 'evidencia_ubicacion', new.evidencia_ubicacion,
      'archivado', new.archivado, 'version', new.version));
END;

CREATE TRIGGER registrar_cambio_predio AFTER UPDATE ON predio BEGIN
  INSERT INTO historial_predio (predio_id, usuario_id, accion, anterior, nuevo)
  VALUES(new.id, new.responsable_id,
    CASE WHEN new.archivado <> old.archivado
      THEN CASE WHEN new.archivado = 1 THEN 'predio.archivado' ELSE 'predio.restaurado' END
      ELSE 'predio.actualizado' END,
    json_object('codigo', old.codigo, 'direccion', old.direccion, 'sector', old.sector,
      'uso', old.uso, 'observaciones', old.observaciones, 'ubicacion', json(old.ubicacion),
      'estado_ubicacion', old.estado_ubicacion, 'evidencia_ubicacion', old.evidencia_ubicacion,
      'archivado', old.archivado, 'motivo_archivo', old.motivo_archivo, 'version', old.version),
    json_object('codigo', new.codigo, 'direccion', new.direccion, 'sector', new.sector,
      'uso', new.uso, 'observaciones', new.observaciones, 'ubicacion', json(new.ubicacion),
      'estado_ubicacion', new.estado_ubicacion, 'evidencia_ubicacion', new.evidencia_ubicacion,
      'archivado', new.archivado, 'motivo_archivo', new.motivo_archivo, 'version', new.version));
END;
