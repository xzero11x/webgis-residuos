ALTER TABLE gestion.usuario
  ADD COLUMN campo_programacion_id text REFERENCES bagua_master.ruta_programacion(id) ON DELETE SET NULL,
  ADD CONSTRAINT usuario_jornada_solo_operario
    CHECK (campo_programacion_id IS NULL OR rol = 'operario');
