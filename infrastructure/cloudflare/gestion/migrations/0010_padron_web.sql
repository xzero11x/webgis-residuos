CREATE TABLE persona_web (
  id TEXT PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) >= 2),
  tipo TEXT NOT NULL CHECK (tipo IN ('natural','juridica')),
  documento TEXT UNIQUE CHECK (documento IS NULL OR (length(documento) IN (8,11) AND documento NOT GLOB '*[^0-9]*')),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE TABLE padron_control_web (
  id INTEGER PRIMARY KEY CHECK (id=1),
  version INTEGER NOT NULL CHECK (version>=0)
) STRICT;
INSERT INTO padron_control_web VALUES(1,0);

CREATE TABLE padron_lote_web (
  orden INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  archivo TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256)=64),
  huella TEXT NOT NULL CHECK (length(huella)=64),
  servicio_id TEXT NOT NULL REFERENCES catalogo(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('domiciliario','no_domiciliario')),
  filas INTEGER NOT NULL CHECK (filas > 0),
  resumen TEXT NOT NULL CHECK (json_valid(resumen)),
  version_esperada INTEGER NOT NULL,
  muestra_esperada TEXT NOT NULL,
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revertido_en TEXT,
  revertido_por TEXT REFERENCES cuenta(id),
  motivo_reversion TEXT,
  CHECK ((revertido_en IS NULL AND revertido_por IS NULL AND motivo_reversion IS NULL)
    OR (revertido_en IS NOT NULL AND revertido_por IS NOT NULL AND length(trim(motivo_reversion))>=5))
) STRICT;
CREATE UNIQUE INDEX padron_archivo_vigente ON padron_lote_web(servicio_id,tipo,sha256) WHERE revertido_en IS NULL;

CREATE TABLE padron_fila_web (
  lote_id TEXT NOT NULL REFERENCES padron_lote_web(id),
  fila INTEGER NOT NULL CHECK (fila>0),
  participacion_id TEXT NOT NULL,
  predio_id TEXT NOT NULL REFERENCES predio(id),
  predio_version INTEGER NOT NULL,
  representante_id TEXT NOT NULL REFERENCES persona_web(id),
  codigo_padron TEXT NOT NULL,
  desde TEXT NOT NULL,
  hasta TEXT,
  habitantes INTEGER CHECK (habitantes IS NULL OR habitantes BETWEEN 1 AND 60),
  establecimiento TEXT,
  tipo_establecimiento TEXT,
  zona TEXT,
  PRIMARY KEY(lote_id,fila),
  UNIQUE(lote_id,participacion_id),
  CHECK (hasta IS NULL OR hasta>=desde)
) STRICT;
CREATE INDEX padron_versiones_web ON padron_fila_web(participacion_id,lote_id);
CREATE INDEX padron_predios_web ON padron_fila_web(predio_id);

CREATE TRIGGER padron_validar_lote BEFORE INSERT ON padron_lote_web BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM configuracion WHERE entorno='test')
    OR NOT EXISTS(SELECT 1 FROM cuenta WHERE id=new.responsable_id AND activa=1 AND rol='administrador')
    OR NOT EXISTS(SELECT 1 FROM catalogo WHERE id=new.servicio_id AND activo=1 AND tipo='servicio')
    THEN RAISE(ABORT,'PADRON_FORBIDDEN') END;
  SELECT CASE WHEN new.version_esperada<>(SELECT version FROM padron_control_web WHERE id=1)
    OR new.muestra_esperada<>coalesce((SELECT version FROM muestra_revision WHERE id=1),'')
    THEN RAISE(ABORT,'PADRON_STALE') END;
END;

CREATE TRIGGER padron_version_alta AFTER INSERT ON padron_lote_web BEGIN
  UPDATE padron_control_web SET version=version+1 WHERE id=1;
END;

CREATE TRIGGER padron_version_reversion AFTER UPDATE OF revertido_en ON padron_lote_web
WHEN old.revertido_en IS NULL AND new.revertido_en IS NOT NULL BEGIN
  UPDATE padron_control_web SET version=version+1 WHERE id=1;
END;

CREATE TRIGGER padron_validar_predio BEFORE INSERT ON padron_fila_web BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM predio WHERE id=new.predio_id AND version=new.predio_version AND archivado=0)
    THEN RAISE(ABORT,'PADRON_STALE') END;
END;

CREATE VIEW padron_membresia_vigente AS
SELECT f.*,l.servicio_id,l.tipo,l.orden AS lote_orden
FROM padron_fila_web f JOIN padron_lote_web l ON l.id=f.lote_id AND l.revertido_en IS NULL
WHERE NOT EXISTS (SELECT 1 FROM padron_fila_web siguiente
  JOIN padron_lote_web posterior ON posterior.id=siguiente.lote_id AND posterior.revertido_en IS NULL
  WHERE siguiente.participacion_id=f.participacion_id AND posterior.orden>l.orden);

DROP VIEW participacion_web_actual;
CREATE VIEW participacion_web_actual AS
SELECT f.participacion_id AS id,f.predio_id,f.servicio_id,f.desde,f.hasta,f.codigo_padron,f.representante_id
FROM padron_membresia_vigente f
UNION ALL
SELECT json_extract(a.value,'$.id'),m.predio_id,json_extract(a.value,'$.servicio_id'),
  json_extract(a.value,'$.desde'),json_extract(a.value,'$.hasta'),json_extract(a.value,'$.codigo_padron'),NULL
FROM muestra_predio m, json_each(m.datos,'$.participaciones') a
WHERE m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)
  AND NOT EXISTS (SELECT 1 FROM padron_membresia_vigente f WHERE f.participacion_id=json_extract(a.value,'$.id'));
