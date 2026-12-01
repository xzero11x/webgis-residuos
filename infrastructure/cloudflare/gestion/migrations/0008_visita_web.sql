CREATE TABLE visita_web (
  id TEXT PRIMARY KEY,
  participacion_id TEXT NOT NULL,
  predio_id TEXT NOT NULL REFERENCES predio(id),
  servicio_id TEXT NOT NULL REFERENCES catalogo(id),
  fecha TEXT NOT NULL,
  resultado TEXT NOT NULL CHECK (resultado IN ('entrego','no_entrego','ausente')),
  entregas TEXT NOT NULL CHECK (json_valid(entregas) AND json_type(entregas)='array'),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (participacion_id, fecha)
) STRICT;
CREATE INDEX visita_web_predio ON visita_web(predio_id, fecha DESC);
CREATE INDEX visita_web_fecha ON visita_web(fecha);
