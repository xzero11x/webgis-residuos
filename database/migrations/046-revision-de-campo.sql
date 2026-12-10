CREATE TABLE gestion.revision_campo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participacion_id uuid NOT NULL REFERENCES gestion.participacion(id),
  tema text NOT NULL CHECK (tema IN ('persona', 'direccion', 'ubicacion')),
  detalle text NOT NULL CHECK (length(trim(detalle)) BETWEEN 5 AND 400),
  registrado_por uuid NOT NULL REFERENCES gestion.usuario(id),
  registrado_en timestamptz NOT NULL DEFAULT now(),
  resuelto_por uuid REFERENCES gestion.usuario(id),
  resuelto_en timestamptz,
  resolucion text CHECK (resolucion IS NULL OR length(trim(resolucion)) BETWEEN 5 AND 400),
  CHECK ((resuelto_por IS NULL AND resuelto_en IS NULL AND resolucion IS NULL)
    OR (resuelto_por IS NOT NULL AND resuelto_en IS NOT NULL AND resolucion IS NOT NULL))
);
CREATE INDEX revision_campo_pendiente ON gestion.revision_campo(registrado_en DESC)
  WHERE resuelto_en IS NULL;
