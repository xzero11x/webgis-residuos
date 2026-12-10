# WEBGIS BAGUA · MVP de servicios y participación

BAGUA MASTER permite a la Gerencia de Gestión Ambiental organizar los servicios
de recolección en Bagua, mantener un padrón territorial y obtener resultados a
partir del trabajo registrado en campo.

## Espacios de trabajo

| Espacio            | Trabajo                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Predios y personas | Buscar por nombre, dirección, DNI o ruta según los permisos. Consultar vínculos y horarios, abrir el QR y localizar el predio en el mapa. |
| Recolección        | Consultar rutas y turnos, gestionar cambios y suspensiones, inscribir participantes y registrar visitas directamente desde el programa.   |
| Resultados         | Consultar inscritos al cierre y visitas por programa, periodo y sector. Abrir la misma ficha de Recolección o exportar registros.         |

En Predios y personas, la ficha muestra la etiqueta QR junto a la dirección y
presenta primero las personas vinculadas y los horarios. Desde 960 px el mapa
aparece en una tarjeta que se puede ampliar u ocultar. En pantallas estrechas se
abre a ancho completo y conserva la ficha seleccionada al volver. La ficha de
Recolección comparte los mismos datos y acciones.

El personal de campo entra a **Mi jornada**. Puede buscar o escanear un predio,
inscribir participantes y registrar si entregaron, no entregaron o estuvieron
ausentes. Las visitas pendientes se sincronizan tras recuperar la señal. Los
pesos aparecen en resultados cuando se registró una medición.

## Acceso

- **Gerencia** entra a Resultados, consulta y opera los tres espacios, y puede archivar o restaurar
  predios con motivo documentado.
- **Oficina** entra a Predios y personas. Mantiene el padrón, opera los programas y gestiona la programación.
- **Operario de campo** inscribe y registra visitas desde su jornada. Administración
  puede asignarle una programación selectiva.
- **Administración técnica** gestiona usuarios, catálogos y auditoría.
- **Consulta** conserva acceso de lectura con la información personal restringida.

La consulta por dirección y mapa se utiliza internamente para atender solicitudes
de horarios. El acceso a vecinos requiere autorización municipal. Los registros
sintéticos se usan en entornos local o test para verificar los recorridos.
La validación institucional y las pruebas son consultables en el
[avance verificado](docs/avance-verificado.md).
