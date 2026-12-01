INSERT INTO configuracion VALUES ('test') ON CONFLICT DO NOTHING;

INSERT INTO predio (
  id, codigo, direccion, sector, uso, observaciones, busqueda, ubicacion,
  estado_ubicacion, evidencia_ubicacion, responsable_id
)
SELECT '81d8b013-8879-4a48-94b6-412b7b974129', 'DEMO-P001',
       'Referencia de demostración junto a la plaza de Bagua', 'Cercado', 'Vivienda',
       'Registro completamente sintético para la presentación.',
       'demo-p001 referencia de demostracion junto a la plaza de bagua cercado',
       '{"type":"Point","coordinates":[-78.5316,-5.6389]}',
       'aproximada', 'Punto cartográfico de ensayo, sin vínculo con un predio real.', id
  FROM cuenta WHERE correo = 'presentacion@bagua.example'
ON CONFLICT(codigo) DO NOTHING;

INSERT INTO predio (
  id, codigo, direccion, sector, uso, observaciones, busqueda, estado_ubicacion,
  evidencia_ubicacion, responsable_id
)
SELECT '3b010d3b-c7a1-468c-a733-669083318c7f', 'DEMO-P002',
       'Vivienda ficticia pendiente de ubicación', 'Sector de ensayo', 'Vivienda',
       'Permite demostrar cómo consultar, editar, archivar y restaurar un predio.',
       'demo-p002 vivienda ficticia pendiente de ubicacion sector de ensayo', 'pendiente', '', id
  FROM cuenta WHERE correo = 'presentacion@bagua.example'
ON CONFLICT(codigo) DO NOTHING;

INSERT INTO catalogo (id, tipo, codigo, nombre, responsable_id)
SELECT '55363352-8a0d-44b0-ade7-629479e5cbb6', 'servicio', 'TEST-REC',
       'Recolección selectiva de demostración', id
  FROM cuenta WHERE correo = 'presentacion@bagua.example'
ON CONFLICT(tipo,codigo) DO NOTHING;
