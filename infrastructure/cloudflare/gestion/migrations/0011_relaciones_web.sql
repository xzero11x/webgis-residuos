CREATE TABLE vinculo_web (
  id TEXT PRIMARY KEY,
  predio_id TEXT NOT NULL REFERENCES predio(id),
  persona_id TEXT NOT NULL REFERENCES persona_web(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('contribuyente','ocupante','propietario_declarado','responsable','otro')),
  desde TEXT NOT NULL,
  hasta TEXT,
  evidencia TEXT NOT NULL,
  motivo_cierre TEXT,
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  CHECK (hasta IS NULL OR hasta>=desde)
) STRICT;
CREATE INDEX vinculo_web_predio ON vinculo_web(predio_id,desde DESC);
CREATE INDEX vinculo_web_persona ON vinculo_web(persona_id,desde DESC);

CREATE TABLE unidad_web (
  id TEXT PRIMARY KEY,
  predio_id TEXT NOT NULL REFERENCES predio(id),
  codigo TEXT NOT NULL COLLATE NOCASE,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('unidad','seccion')),
  evidencia TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  UNIQUE(predio_id,codigo)
) STRICT;

CREATE TABLE relacion_unidad_web (
  id TEXT PRIMARY KEY,
  unidad_id TEXT NOT NULL REFERENCES unidad_web(id),
  persona_id TEXT REFERENCES persona_web(id),
  servicio_id TEXT REFERENCES catalogo(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('contribuyente','ocupante','propietario_declarado','responsable','otro','servicio')),
  estado TEXT CHECK (estado IN ('prevista','pendiente','confirmada')),
  desde TEXT NOT NULL,
  hasta TEXT,
  evidencia TEXT NOT NULL,
  motivo_cierre TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  CHECK (hasta IS NULL OR hasta>=desde),
  CHECK ((tipo='servicio' AND servicio_id IS NOT NULL AND persona_id IS NULL AND estado IS NOT NULL)
     OR (tipo<>'servicio' AND persona_id IS NOT NULL AND servicio_id IS NULL AND estado IS NULL))
) STRICT;
CREATE INDEX relacion_unidad_web_unidad ON relacion_unidad_web(unidad_id,desde DESC);
CREATE INDEX relacion_unidad_web_persona ON relacion_unidad_web(persona_id);
CREATE INDEX relacion_unidad_web_servicio ON relacion_unidad_web(servicio_id,desde DESC);

CREATE TRIGGER vinculo_web_validar BEFORE INSERT ON vinculo_web BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM predio WHERE id=new.predio_id AND archivado=0)
    THEN RAISE(ABORT,'PREDIO_ARCHIVED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM vinculo_web v WHERE v.predio_id=new.predio_id
    AND v.persona_id=new.persona_id AND v.tipo=new.tipo
    AND (new.hasta IS NULL OR v.desde<=new.hasta) AND (v.hasta IS NULL OR v.hasta>=new.desde))
    THEN RAISE(ABORT,'PERIOD_OVERLAP') END;
END;

CREATE TRIGGER relacion_unidad_web_validar BEFORE INSERT ON relacion_unidad_web BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM unidad_web u JOIN predio p ON p.id=u.predio_id
    WHERE u.id=new.unidad_id AND u.activa=1 AND p.archivado=0) THEN RAISE(ABORT,'UNIDAD_INACTIVE') END;
  SELECT CASE WHEN new.servicio_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM catalogo c
    WHERE c.id=new.servicio_id AND c.tipo='servicio' AND c.activo=1) THEN RAISE(ABORT,'SERVICE_INACTIVE') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM relacion_unidad_web r WHERE r.unidad_id=new.unidad_id
    AND r.persona_id IS new.persona_id AND r.servicio_id IS new.servicio_id AND r.tipo=new.tipo
    AND (new.hasta IS NULL OR r.desde<=new.hasta) AND (r.hasta IS NULL OR r.hasta>=new.desde))
    THEN RAISE(ABORT,'PERIOD_OVERLAP') END;
END;

CREATE TRIGGER vinculo_web_creado AFTER INSERT ON vinculo_web BEGIN
  INSERT INTO historial_predio(predio_id,usuario_id,accion,nuevo)
  VALUES(new.predio_id,new.responsable_id,'vinculo.creado',json_object('id',new.id,'tipo',new.tipo,'desde',new.desde));
END;
CREATE TRIGGER vinculo_web_cerrado AFTER UPDATE OF hasta ON vinculo_web BEGIN
  INSERT INTO historial_predio(predio_id,usuario_id,accion,nuevo)
  VALUES(new.predio_id,new.responsable_id,'vinculo.cerrado',json_object('id',new.id,'hasta',new.hasta,'motivo',new.motivo_cierre));
END;
CREATE TRIGGER unidad_web_creada AFTER INSERT ON unidad_web BEGIN
  INSERT INTO historial_predio(predio_id,usuario_id,accion,nuevo)
  VALUES(new.predio_id,new.responsable_id,'unidad.creada',json_object('id',new.id,'codigo',new.codigo,'nombre',new.nombre));
END;
CREATE TRIGGER unidad_web_actualizada AFTER UPDATE ON unidad_web BEGIN
  INSERT INTO historial_predio(predio_id,usuario_id,accion,anterior,nuevo)
  VALUES(new.predio_id,new.responsable_id,'unidad.actualizada',
    json_object('id',old.id,'version',old.version,'activa',old.activa,'nombre',old.nombre,'evidencia',old.evidencia),
    json_object('id',new.id,'version',new.version,'activa',new.activa,'nombre',new.nombre,'evidencia',new.evidencia));
END;
CREATE TRIGGER relacion_unidad_web_creada AFTER INSERT ON relacion_unidad_web BEGIN
  INSERT INTO historial_predio(predio_id,usuario_id,accion,nuevo)
  SELECT predio_id,new.responsable_id,'unidad.relacion_creada',json_object('id',new.id,'tipo',new.tipo,'desde',new.desde)
  FROM unidad_web WHERE id=new.unidad_id;
END;
CREATE TRIGGER relacion_unidad_web_cerrada AFTER UPDATE OF hasta ON relacion_unidad_web BEGIN
  INSERT INTO historial_predio(predio_id,usuario_id,accion,nuevo)
  SELECT predio_id,new.responsable_id,'unidad.relacion_cerrada',json_object('id',new.id,'hasta',new.hasta,'motivo',new.motivo_cierre)
  FROM unidad_web WHERE id=new.unidad_id;
END;

CREATE VIEW vinculo_predio_actual AS
SELECT id,predio_id,persona_id,tipo,desde,hasta,evidencia FROM vinculo_web
UNION ALL
SELECT 'padron-'||f.participacion_id,f.predio_id,f.representante_id,'responsable_servicio',f.desde,f.hasta,'Padrón de ensayo'
FROM padron_membresia_vigente f;
