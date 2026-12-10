ALTER TABLE gestion.usuario DROP CONSTRAINT usuario_rol_check;
ALTER TABLE gestion.usuario ADD CONSTRAINT usuario_rol_check
  CHECK (rol IN ('administrador', 'gerencia', 'registro', 'operario', 'consulta'));
