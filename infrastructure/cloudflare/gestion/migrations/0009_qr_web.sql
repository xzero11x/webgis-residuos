CREATE TABLE codigo_qr_web (
  codigo TEXT PRIMARY KEY CHECK (length(codigo)=8),
  predio_id TEXT NOT NULL REFERENCES predio(id),
  generado_por TEXT NOT NULL REFERENCES cuenta(id),
  generado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revocado_por TEXT REFERENCES cuenta(id),
  revocado_en TEXT,
  motivo TEXT,
  escaneos INTEGER NOT NULL DEFAULT 0 CHECK (escaneos >= 0),
  ultimo_escaneo TEXT,
  CHECK ((revocado_en IS NULL AND revocado_por IS NULL AND motivo IS NULL)
    OR (revocado_en IS NOT NULL AND revocado_por IS NOT NULL AND length(trim(motivo)) >= 5))
) STRICT;

CREATE UNIQUE INDEX qr_web_vigente ON codigo_qr_web(predio_id) WHERE revocado_en IS NULL;
CREATE INDEX qr_web_historial ON codigo_qr_web(predio_id, generado_en DESC);

ALTER TABLE visita_web ADD COLUMN origen TEXT NOT NULL DEFAULT 'lista' CHECK (origen IN ('lista','qr','codigo'));
ALTER TABLE visita_web ADD COLUMN qr_codigo TEXT REFERENCES codigo_qr_web(codigo);
ALTER TABLE visita_web ADD COLUMN observaciones TEXT NOT NULL DEFAULT '';

CREATE VIEW participacion_web_actual AS
SELECT json_extract(a.value,'$.id') AS id, m.predio_id, json_extract(a.value,'$.servicio_id') AS servicio_id,
  json_extract(a.value,'$.desde') AS desde, json_extract(a.value,'$.hasta') AS hasta,
  json_extract(a.value,'$.codigo_padron') AS codigo_padron
FROM muestra_predio m, json_each(m.datos,'$.participaciones') a
WHERE m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1);
