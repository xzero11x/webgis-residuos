CREATE TABLE cuenta (
  id TEXT PRIMARY KEY,
  correo TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('administrador', 'registro', 'consulta')),
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1))
) STRICT;

-- Fila creada explícitamente al aprovisionar una base separada de pruebas.
CREATE TABLE configuracion (
  entorno TEXT PRIMARY KEY CHECK (entorno = 'test')
) STRICT;

CREATE TABLE catalogo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('servicio', 'material')),
  codigo TEXT NOT NULL,
  nombre TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  responsable_id TEXT NOT NULL REFERENCES cuenta(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (tipo, codigo)
) STRICT;

CREATE TABLE historial_catalogo (
  id INTEGER PRIMARY KEY,
  entrada_id TEXT NOT NULL REFERENCES catalogo(id),
  usuario_id TEXT NOT NULL REFERENCES cuenta(id),
  accion TEXT NOT NULL,
  anterior TEXT,
  nuevo TEXT NOT NULL,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TRIGGER catalogo_creado AFTER INSERT ON catalogo BEGIN
  INSERT INTO historial_catalogo(entrada_id, usuario_id, accion, nuevo)
  VALUES (
    new.id, new.responsable_id, 'catalogo.' || new.tipo || '.creado',
    json_object('id', new.id, 'codigo', new.codigo, 'nombre', new.nombre, 'activo', new.activo)
  );
END;

CREATE TRIGGER catalogo_estado AFTER UPDATE OF activo ON catalogo BEGIN
  INSERT INTO historial_catalogo(entrada_id, usuario_id, accion, anterior, nuevo)
  VALUES (
    new.id, new.responsable_id, 'catalogo.' || new.tipo || '.estado',
    json_object('id', old.id, 'codigo', old.codigo, 'nombre', old.nombre, 'activo', old.activo),
    json_object('id', new.id, 'codigo', new.codigo, 'nombre', new.nombre, 'activo', new.activo)
  );
END;
