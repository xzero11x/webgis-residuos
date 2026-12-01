CREATE TABLE aviso_web (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('suspension','cambio_horario','informativo')),
  titulo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  programaciones TEXT NOT NULL CHECK (json_valid(programaciones) AND json_type(programaciones)='array'),
  desde TEXT NOT NULL,
  hasta TEXT NOT NULL CHECK (hasta>=desde),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  retirado_en TEXT,
  retirado_por TEXT REFERENCES cuenta(id),
  motivo_retiro TEXT,
  CHECK ((retirado_en IS NULL AND retirado_por IS NULL AND motivo_retiro IS NULL)
    OR (retirado_en IS NOT NULL AND retirado_por IS NOT NULL AND length(trim(motivo_retiro))>=5))
) STRICT;
CREATE INDEX aviso_web_vigencia ON aviso_web(desde,hasta) WHERE retirado_en IS NULL;

CREATE TRIGGER salida_aviso_suspendido BEFORE INSERT ON recorrido_web
WHEN EXISTS (
  SELECT 1 FROM aviso_web a WHERE a.tipo='suspension' AND a.retirado_en IS NULL
    AND NEW.fecha BETWEEN a.desde AND a.hasta
    AND (json_array_length(a.programaciones)=0 OR EXISTS (
      SELECT 1 FROM json_each(a.programaciones) p WHERE p.value=NEW.programacion_id
    ))
) BEGIN
  SELECT RAISE(ABORT,'ROUTE_SUSPENDED');
END;
