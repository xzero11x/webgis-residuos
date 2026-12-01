CREATE TABLE empadronamiento_web (
  id TEXT PRIMARY KEY,
  predio_id TEXT NOT NULL REFERENCES predio(id),
  predio_version INTEGER NOT NULL,
  servicio_id TEXT NOT NULL REFERENCES catalogo(id),
  persona_id TEXT NOT NULL REFERENCES persona_web(id),
  codigo_padron TEXT NOT NULL UNIQUE,
  tipo TEXT NOT NULL CHECK (tipo IN ('domiciliario','no_domiciliario')),
  desde TEXT NOT NULL,
  habitantes INTEGER CHECK (habitantes BETWEEN 1 AND 60),
  establecimiento TEXT,
  tipo_establecimiento TEXT,
  consentimiento INTEGER NOT NULL CHECK (consentimiento=1),
  sticker TEXT REFERENCES codigo_qr_web(codigo),
  solicitud TEXT NOT NULL CHECK (length(solicitud)=64),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(predio_id,servicio_id)
) STRICT;

DROP VIEW participacion_web_actual;
CREATE VIEW participacion_web_actual AS
SELECT f.participacion_id AS id,f.predio_id,f.servicio_id,f.desde,f.hasta,f.codigo_padron,f.representante_id
FROM padron_membresia_vigente f
UNION ALL
SELECT e.id,e.predio_id,e.servicio_id,e.desde,NULL,e.codigo_padron,e.persona_id
FROM empadronamiento_web e
WHERE NOT EXISTS (SELECT 1 FROM padron_membresia_vigente f WHERE f.participacion_id=e.id)
UNION ALL
SELECT json_extract(a.value,'$.id'),m.predio_id,json_extract(a.value,'$.servicio_id'),
  json_extract(a.value,'$.desde'),json_extract(a.value,'$.hasta'),json_extract(a.value,'$.codigo_padron'),NULL
FROM muestra_predio m, json_each(m.datos,'$.participaciones') a
WHERE m.version_fuente=(SELECT version FROM muestra_revision WHERE id=1)
  AND NOT EXISTS (SELECT 1 FROM padron_membresia_vigente f WHERE f.participacion_id=json_extract(a.value,'$.id'));

DROP VIEW vinculo_predio_actual;
CREATE VIEW vinculo_predio_actual AS
SELECT id,predio_id,persona_id,tipo,desde,hasta,evidencia FROM vinculo_web
UNION ALL
SELECT 'padron-'||f.id,f.predio_id,f.representante_id,'responsable_servicio',f.desde,f.hasta,'Padrón de ensayo'
FROM participacion_web_actual f WHERE f.representante_id IS NOT NULL;

CREATE TRIGGER empadronamiento_valida_web BEFORE INSERT ON empadronamiento_web BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM configuracion WHERE entorno='test')
    OR NOT EXISTS(SELECT 1 FROM cuenta WHERE id=NEW.responsable_id AND activa=1 AND rol<>'consulta')
    OR NOT EXISTS(SELECT 1 FROM catalogo WHERE id=NEW.servicio_id AND activo=1 AND tipo='servicio')
    THEN RAISE(ABORT,'ENROLL_FORBIDDEN') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM predio WHERE id=NEW.predio_id AND archivado=0 AND version=NEW.predio_version)
    THEN RAISE(ABORT,'ENROLL_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM participacion_web_actual a
    WHERE a.predio_id=NEW.predio_id AND a.servicio_id=NEW.servicio_id
      AND (a.hasta IS NULL OR a.hasta>=NEW.desde)) THEN RAISE(ABORT,'ALREADY_ENROLLED') END;
  SELECT CASE WHEN NEW.sticker IS NOT NULL AND NOT EXISTS(SELECT 1 FROM codigo_qr_web
    WHERE codigo=NEW.sticker AND predio_id=NEW.predio_id AND revocado_en IS NULL)
    THEN RAISE(ABORT,'ENROLL_CONFLICT') END;
END;

CREATE TRIGGER empadronamiento_registra_web AFTER INSERT ON empadronamiento_web BEGIN
  UPDATE padron_control_web SET version=version+1 WHERE id=1;
  INSERT INTO historial_predio(predio_id,usuario_id,accion,nuevo)
  VALUES(NEW.predio_id,NEW.responsable_id,'padron.empadronado',
    json_object('id',NEW.id,'servicio',NEW.servicio_id,'codigoPadron',NEW.codigo_padron,'desde',NEW.desde));
END;
