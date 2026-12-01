CREATE TABLE acceso_abreviado (
  cuenta_id TEXT PRIMARY KEY REFERENCES clave_acceso(cuenta_id),
  alias TEXT NOT NULL UNIQUE COLLATE NOCASE,
  huella TEXT NOT NULL CHECK (length(huella) = 64)
) STRICT;

CREATE TRIGGER revocar_sesion_por_cambio_de_codigo_abreviado AFTER UPDATE ON acceso_abreviado BEGIN
  DELETE FROM sesion_privada WHERE cuenta_id = new.cuenta_id;
END;
