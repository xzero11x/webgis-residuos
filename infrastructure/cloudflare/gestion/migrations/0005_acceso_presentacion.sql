CREATE TABLE acceso_presentacion (
  cuenta_id TEXT PRIMARY KEY REFERENCES clave_acceso(cuenta_id),
  alias TEXT NOT NULL UNIQUE COLLATE NOCASE,
  huella TEXT NOT NULL CHECK (length(huella) = 64)
) STRICT;

CREATE TRIGGER revocar_sesion_por_cambio_de_acceso_presentacion
AFTER UPDATE ON acceso_presentacion BEGIN
  DELETE FROM sesion_privada WHERE cuenta_id = new.cuenta_id;
END;
