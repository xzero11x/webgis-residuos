CREATE TABLE clave_acceso (
  cuenta_id TEXT PRIMARY KEY REFERENCES cuenta(id),
  huella TEXT NOT NULL CHECK (length(huella) = 64)
) STRICT;

CREATE TABLE sesion_privada (
  huella TEXT PRIMARY KEY CHECK (length(huella) = 64),
  cuenta_id TEXT NOT NULL REFERENCES clave_acceso(cuenta_id),
  vence INTEGER NOT NULL
) STRICT;
CREATE INDEX sesion_privada_vencimiento ON sesion_privada(vence);

CREATE TRIGGER revocar_sesion_por_cambio_de_clave AFTER UPDATE ON clave_acceso BEGIN
  DELETE FROM sesion_privada WHERE cuenta_id = new.cuenta_id;
END;
CREATE TRIGGER revocar_sesion_por_desactivacion AFTER UPDATE OF activa ON cuenta
WHEN new.activa = 0 BEGIN
  DELETE FROM sesion_privada WHERE cuenta_id = new.id;
END;
