CREATE TABLE recorrido_web (
  id TEXT PRIMARY KEY,
  programacion_id TEXT NOT NULL,
  fecha TEXT NOT NULL,
  programa TEXT NOT NULL CHECK (json_valid(programa)),
  conductor_id TEXT NOT NULL REFERENCES cuenta(id),
  salida TEXT NOT NULL,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  estado TEXT NOT NULL DEFAULT 'en_curso' CHECK (estado IN ('en_curso','interrumpida','completada')),
  motivo TEXT,
  UNIQUE (programacion_id, fecha),
  CHECK ((estado='interrumpida')=(motivo IS NOT NULL))
) STRICT;
CREATE INDEX recorrido_web_fecha ON recorrido_web(fecha, programacion_id);

CREATE TABLE recorrido_evento_web (
  id TEXT PRIMARY KEY,
  recorrido_id TEXT NOT NULL REFERENCES recorrido_web(id),
  actor_id TEXT NOT NULL REFERENCES cuenta(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('paso','llegada','interrumpir','reanudar')),
  momento TEXT NOT NULL,
  punto_id TEXT,
  motivo TEXT,
  registrado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((tipo='paso')=(punto_id IS NOT NULL)),
  CHECK ((tipo='interrumpir')=(motivo IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX recorrido_paso_web ON recorrido_evento_web(recorrido_id,punto_id) WHERE tipo='paso';
CREATE INDEX recorrido_evento_orden_web ON recorrido_evento_web(recorrido_id,momento);

CREATE TRIGGER recorrido_evento_valido_web BEFORE INSERT ON recorrido_evento_web BEGIN
  SELECT CASE WHEN NOT EXISTS(
    SELECT 1 FROM recorrido_web r JOIN cuenta c ON c.id=NEW.actor_id
    WHERE r.id=NEW.recorrido_id AND c.activa=1 AND c.rol<>'consulta'
      AND (c.rol='administrador' OR r.conductor_id=c.id)
      AND NEW.momento >= r.salida
      AND (r.estado='interrumpida')=(NEW.tipo='reanudar')
      AND (NEW.tipo<>'paso' OR EXISTS(
        SELECT 1 FROM json_each(r.programa, '$.puntos') p WHERE p.value->>'id'=NEW.punto_id
      ))
  ) THEN RAISE(ABORT, 'INVALID_ROUTE_EVENT') END;
END;

CREATE TRIGGER recorrido_estado_web AFTER INSERT ON recorrido_evento_web BEGIN
  UPDATE recorrido_web SET
    estado=CASE NEW.tipo WHEN 'llegada' THEN 'completada' WHEN 'interrumpir' THEN 'interrumpida' ELSE 'en_curso' END,
    motivo=NEW.motivo
  WHERE id=NEW.recorrido_id;
END;
