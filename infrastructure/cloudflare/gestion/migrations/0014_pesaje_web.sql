CREATE TABLE pesaje_web (
  id TEXT PRIMARY KEY,
  ejecucion_id TEXT REFERENCES recorrido_web(id),
  destino TEXT NOT NULL CHECK (destino='relleno'),
  fecha TEXT NOT NULL,
  hora TEXT,
  ticket TEXT NOT NULL COLLATE NOCASE,
  vehiculo TEXT NOT NULL,
  bruto REAL NOT NULL CHECK (bruto>0 AND bruto<=60000),
  tara REAL NOT NULL CHECK (tara>=0 AND tara<=40000 AND tara<bruto),
  neto REAL GENERATED ALWAYS AS (bruto-tara) STORED,
  observaciones TEXT NOT NULL,
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  registrado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  anulado_en TEXT,
  anulado_por TEXT REFERENCES cuenta(id),
  motivo_anulacion TEXT,
  CHECK ((anulado_en IS NULL AND anulado_por IS NULL AND motivo_anulacion IS NULL)
    OR (anulado_en IS NOT NULL AND anulado_por IS NOT NULL AND length(trim(motivo_anulacion))>=5))
) STRICT;
CREATE INDEX pesaje_web_fecha ON pesaje_web(fecha);
CREATE INDEX pesaje_web_recorrido ON pesaje_web(ejecucion_id) WHERE anulado_en IS NULL;
CREATE UNIQUE INDEX pesaje_web_ticket ON pesaje_web(destino,ticket) WHERE anulado_en IS NULL;

CREATE TRIGGER pesaje_valida_recorrido_web BEFORE INSERT ON pesaje_web
WHEN NEW.ejecucion_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM recorrido_web r WHERE r.id=NEW.ejecucion_id AND r.fecha<=NEW.fecha
      AND r.programa->>'destino'='relleno'
      AND (SELECT count(*) FROM recorrido_evento_web x WHERE x.recorrido_id=r.id AND x.tipo='llegada') >
        (SELECT count(*) FROM pesaje_web p WHERE p.ejecucion_id=r.id AND p.anulado_en IS NULL)
  ) THEN RAISE(ABORT,'NO_PENDING_ARRIVAL') END;
END;
