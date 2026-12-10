# WEBGIS BAGUA

**BAGUA MASTER** es el espacio de trabajo interno de la Gerencia de Gestión Ambiental.
Abrir [WEBGIS BAGUA local](http://localhost:8080/bagua-master).

[Producto](PRODUCT.md) · [Estado y evidencia](docs/avance-verificado.md) ·
[Acuerdos del repositorio](AGENTS.md).

## Abrir y probar BAGUA MASTER

Requisitos: Node.js 24, npm 11 y Docker Desktop con contenedores Linux.

```sh
npm ci
npm run setup:env
npm run infra:up
```

Antes de crear cuentas o muestras, configurar una copia local/test conforme a
[segregación de fixtures](docs/segregacion-fixtures.md): `BAGUA_DEPLOYMENT=local`
o `test` y `BAGUA_FIXTURE_DATABASE` igual a la base realmente conectada. Nunca
etiquetar una instancia institucional como local. Si cambia la configuración con
Compose ya iniciado, recrear el backend como indica esa guía. Las plantillas
bloquean las escrituras sintéticas por defecto. Con la copia habilitada:

```sh
npm run gestion:usuario -- --usuario=mvp-admin --rol=administrador
npm run gestion:seed
```

Inicia sesión con el usuario y la contraseña guardados en
`artifacts/accesos-locales/mvp-admin.txt`. La cuenta local se crea una sola vez y
el comando conserva la contraseña si el usuario ya existe. El formato admite
usuarios de cuatro caracteres como mínimo, sin espacios, y contraseñas de seis
caracteres o más. El aprovisionamiento genera una contraseña larga por defecto.
`--corta` genera seis caracteres para un ensayo local. Mantén
`BAGUA_ACCESO_LIBRE=false` para probar la separación real por roles.

Oficina entra a **Predios y personas** y Gerencia entra a **Resultados**.
La ficha incluye el mapa y la etiqueta QR. En **Recolección** puedes cambiar
un horario o registrar una visita desde la lista del programa. El operario
entra a **Mi jornada**. Administración técnica gestiona
cuentas, roles, catálogos y auditoría desde el menú de cuenta. El QR abre la misma
visita de campo por detrás de la sesión.

La cartografía requiere las PMTiles y recursos locales existentes, según la
[puesta en marcha](docs/puesta-en-marcha-2026-11-03.md). El seed administrativo
no descarga ni reconstruye cartografía.

Para recorrer la muestra curada de vivienda, bodega, personas, unidades y entregas,
en la copia local/test habilitada ejecutar:

```sh
docker compose exec -T backend node backend/dist/db/gestion-scenarios.js --experiencia
```

En el mapa, elegir **Predios** y abrir **Jr. Comercio 216** (dirección ficticia de
la demostración). La ficha permite recorrer relaciones y registrar una entrega
sin abandonar el mapa. Ninguna dirección de la muestra atribuye identidad municipal.

<details>
<summary>Referencia histórica del primer visor; no instala ni define BAGUA MASTER</summary>

### Prueba del visor histórico

Requisitos: Node.js 24, npm 11 y Docker Desktop con contenedores Linux.

```sh
npm ci
npm run setup:env
npm run infra:up
npm run seed:demo
```

Abre http://localhost:8080. En **Predios DEMO**, busca `DEMO-001`, selecciónalo y pulsa **Editar predio**.
Guarda un cambio de dirección y recarga: queda persistido en PostGIS. **Nuevo predio**
permite dibujar un polígono tocando el mapa y completar su ficha. Las capas y filtros
permiten explorar predios, rutas, puntos y sectores.

- 24 predios ficticios, 3 servicios, 3 rutas DEMO sobre calles de OpenStreetMap,
  6 puntos y 2 sectores provisionales.
- Personas con vínculo explícito: contribuyente no implica propietario.
- Ficha lateral en escritorio y panel inferior expandible en móvil.
- Búsqueda por código, dirección o persona; filtros combinados de servicio, ruta y sector.
- Creación, edición, consulta y eliminación de predios, con validación espacial y transacciones.

Todos los datos operativos son DEMO, incluidos los creados desde esta versión.
Los polígonos no representan linderos catastrales oficiales. El ámbito de navegación
es provisional; el modelo funcional seguirá ajustándose con la Gerencia. Las rutas municipales documentales se mantienen separadas de los datos DEMO.

</details>

| Dirección                                         | Contenido                                                  |
| ------------------------------------------------- | ---------------------------------------------------------- |
| http://localhost:8080                             | Visor municipal histórico (si está habilitado)             |
| http://localhost:8080/sistema                     | Estado de API y PostGIS                                    |
| http://localhost:8080/api/health                  | Disponibilidad del proceso                                 |
| http://localhost:8080/api/ready                   | Conexión con PostgreSQL/PostGIS                            |
| http://localhost:8080/api/docs/                   | Swagger y endpoints funcionales                            |
| http://localhost:8080/bagua-master                | Entrada por rol                                            |
| http://localhost:8080/bagua-master/servicios      | Programación, suspensiones y programas selectivos          |
| http://localhost:8080/bagua-master/padron         | Directorio, expedientes, importación y revisiones de campo |
| http://localhost:8080/bagua-master/mapa           | Mapa de Bagua y consulta de horarios por ubicación         |
| http://localhost:8080/bagua-master/campo          | Jornada de campo y registro por lista o QR                 |
| http://localhost:8080/bagua-master/resultados     | Resultados por programa, periodo y sector                  |
| http://localhost:8080/bagua-master/administracion | Cuentas, catálogos y auditoría                             |

## BAGUA MASTER

El MVP corre en Docker con PostgreSQL/PostGIS, teselas PMTiles de Overture y
las rutas documentales DWG. El mapa y los expedientes se conectan mediante la
búsqueda universal. Las fuentes originales quedan disponibles para reproducir
la cartografía.

- [Cartografía](docs/bagua-master.md)
- [Coherencia interna del mapa](docs/coherencia-interna.md)
- [Avance técnico](docs/avance-verificado.md)

## Rutas municipales del visor histórico — reproducción técnica

Los comandos y conteos de esta sección documentan extracciones/importaciones
históricas, no resultados reejecutados en esta tarea. Sus rutas PDF no se incorporan
al catálogo activo de BAGUA MASTER, que conserva únicamente DWG. No ejecutar estos
procesos para un cambio visual ni sin sus originales y herramientas locales.

### Fuentes y procesamiento

Los originales están en `rutas/` (excluida de Git): hoy, seis DWG. La primera entrega
(`rustas/`: 5 DWG, 4 BAK y 3 PDF) ya se procesó y sus extracciones se conservan. La vista
inicial **Rutas municipales** muestra 1001, 2001, 2002, comercial, Tomaque – Brujo Pata –
Casuarinas (ruta institucional) y **Ruta 2026 · Tomaque, Brujo Pata y Casuarinas**. En **Capas → Trazados por revisar** aparecen
orgánica, La Primavera y otros trazos CAD.
Hay búsqueda, filtros, selección, procedencia y panel responsive. **Contornos CAD**
y **Anotaciones del plano** permiten revisar información adicional.

Después de generar el paquete GIS y reconstruir el backend:

```sh
npm run import:municipal
```

La importación persiste 8 trazados y 82.186 entidades CAD únicas en PostGIS, conserva
los datos DEMO y es idempotente. Horarios, datum pendiente y clasificación dudosa
se señalan expresamente. No se asume que un contorno CAD sea un predio oficial.

[Informe, precisión, archivos GIS y reproducción](docs/municipal-gis.md).
[Tercera pasada: auditoría forense de los DWG](docs/dwg-tercera-pasada.md): lectura nativa del
DWG, objetos perdidos en la conversión, linaje, matriz de coincidencias e incertidumbres
(`npm run gis:forensic`, pruebas con `npm run gis:forensic:test`). Solo extracción: no
modifica PostGIS ni el WebGIS.
[Segunda pasada sobre los DWG](docs/dwg-segunda-pasada.md): hojas, bloques no insertados,
levantamiento topográfico y alineación de Tomaque (`npm run gis:deep`). Sus capas se
revisan en **Técnico → Capas → Segunda pasada DWG**, apagadas por defecto, con
procedencia, nota `crs` y estado «por revisar» en cada ficha:

```sh
npm run gis:deep:package
docker compose build backend
docker compose up -d --no-deps --wait backend
npm run import:segunda-pasada
```

Se guardan en la tabla `cad_second_pass` (migración 004), aparte de rutas, cartografía
y CAD. Desde el 16/10/2026 la traslación medida es el CRS adoptado de Tomaque
(migración 005). Los trazos de bloques no insertados siguen sin fusionarse con las
rutas municipales: es una decisión pendiente.

**Conciliación DWG (16–17/10/2026).** Recupera la Ruta 2026 y sus 238 flechas, y
publica las 136.636 geometrías de los seis DWG para consultarlas en **Técnico → Capas →
Ver geometrías por archivo y capa** (tabla `cad_review`, migración 006). COFOPRI
BAGUA.dwg está en PSAD 56. Desde el 16/10/2026 su CRS adoptado es la traslación medida
contra el CAD de rutas (migración 007,
[detalle](docs/municipal-gis.md#conciliación-del-1617102026)):

```sh
npm run gis:align:cofopri
npm run gis:reconcile
docker compose build backend
docker compose up -d --no-deps --wait backend
npm run import:reconciliation
```

Los originales y el paquete derivado son locales y están excluidos de Git; consulta
el informe para reconstruirlos en otro equipo antes de importar.

## Datos y Docker

```sh
docker compose ps
npm run db:check
npm run db:migrate
npm run seed:demo
npm run infra:down
```

`infra:up` construye y arranca los cuatro servicios; el backend aplica migraciones
pendientes antes de arrancar. `seed:demo` pertenece al legado, requiere destino de fixtures habilitado y es explícito e idempotente: conserva las
ediciones existentes. `infra:down` conserva el volumen y sus datos.

Cuando se desee eliminar **todos los registros DEMO**, incluidos los creados o
editados desde la interfaz, ejecutar `npm run seed:demo:clear`. No elimina registros
no DEMO ni catálogos todavía referenciados por ellos. No es necesario borrar el volumen.

Solo Nginx publica el puerto 8080 en loopback. PostgreSQL permanece en una red
privada accesible por el backend. `setup:env` genera credenciales locales y conserva
los archivos existentes; los `.env` están excluidos de Git.

## Presentación anterior en Cloudflare Workers

La verificación del MVP se realiza contra Docker/PostGIS. Los comandos siguientes
corresponden a la presentación anterior. Roles, programación por vigencia y
resultados del MVP requieren validar la adaptación a D1 antes de publicar esta revisión.

El perfil local permite probar el frontend, teselas, glifos y geometrías de las rutas
documentales sobre D1. La presentación privada añade sesión, expedientes, servicios,
recorridos de campo, resultados, programación de rutas y administración de catálogos de
ensayo. La disponibilidad de operaciones se indica en el [avance](docs/avance-verificado.md).

Con Docker disponible en `http://127.0.0.1:8080` y las rutas documentales cargadas:

```sh
npm run build:cloudflare
node infrastructure/cloudflare/export-route-map.mjs
npx --yes wrangler@4.170.0 d1 migrations apply MAP_DB --config infrastructure/cloudflare/wrangler.local.jsonc --local --persist-to dist/cloudflare/wrangler-state
npx --yes wrangler@4.170.0 d1 execute MAP_DB --config infrastructure/cloudflare/wrangler.local.jsonc --local --persist-to dist/cloudflare/wrangler-state --file dist/cloudflare/route-map.sql
npx --yes wrangler@4.170.0 d1 migrations apply GESTION_DB --config infrastructure/cloudflare/wrangler.local.jsonc --local --persist-to dist/cloudflare/wrangler-state
npx --yes wrangler@4.170.0 dev --config infrastructure/cloudflare/wrangler.local.jsonc --local --ip 127.0.0.1 --port 8787 --persist-to dist/cloudflare/wrangler-state
```

La vista abre en `http://127.0.0.1:8787/bagua-master`. El exportador consulta
únicamente la API local de trazos, flechas y marcadores documentales. Los activos
cartográficos incluidos son el archivo PMTiles, los glifos Noto Sans y su licencia.

Para probar una sesión privada, ejecutar Wrangler con `--var BAGUA_AUTH:private-code`.
`node infrastructure/cloudflare/gestion/provision-account.mjs correo nombre rol`
prepara un SQL de alta o rotación para `GESTION_DB` y un código individual en
`artifacts/accesos-locales/`. Ejecutar únicamente el archivo SQL en D1. La
configuración de activos debe mantener `run_worker_first: true` para autenticar
el mapa, la interfaz y la API. Los códigos se entregan por separado del enlace.
Para asignar un usuario corto a una cuenta que ya existe, usar
`node infrastructure/cloudflare/gestion/simplify-account.mjs correo alias`
y aplicar el `alias.sql` que genera. El código aleatorio tiene 12 caracteres y
se puede ingresar con o sin guiones.
`npm run test:cloudflare` cubre sesiones, permisos, catálogos, predios, consultas de la
muestra y auditoría.

Para el perfil serverless completo, las consultas PostGIS y los repositorios
transaccionales de PostgreSQL requieren un port a SQLite/D1 con pruebas de equivalencia.
Cada entorno usa su propio almacenamiento. Para un servidor o VPS se sigue usando
Docker Compose con PostgreSQL/PostGIS.

### Actualizar la presentación privada

Desde la raíz del proyecto, con Docker en modo de pruebas y sesión de Wrangler activa:

```sh
npm run publicar:web
```

El comando compila los archivos guardados, aplica las migraciones pendientes de D1,
actualiza las rutas documentales y la muestra operativa cuando cambian y publica en el
mismo enlace privado. Al terminar, comprueba que el enlace responde con la nueva
versión y exige sesión.

Para preparar la muestra usa la simulación local cargada con
`scripts/bagua-master/simular_operacion.py`. La exportación de gestión valida el destino
de pruebas y selecciona la fuente sintética y sus registros operativos. Incluye los
identificadores estables de expedientes para que sus enlaces coincidan con Docker.
La actualización concilia los códigos de la muestra y conserva las ediciones hechas
en D1. La copia publicada excluye documentos de identidad, nombres de personas,
credenciales, códigos QR, observaciones libres y posiciones de vehículos.

La configuración de la presentación está en `wrangler.json`. Si vence la sesión de
Cloudflare, ejecuta `npx --yes wrangler@4.170.0 login`.
Usa `npm run publicar:web -- --dry-run` para preparar y verificar el paquete local
antes de publicar.

El flujo de GitHub Actions publica los cambios de `main` a partir del repositorio,
con `CLOUDFLARE_API_TOKEN` como secreto y `CLOUDFLARE_ACCOUNT_ID` como variable.
En [Secrets and variables · Actions](https://github.com/xzero11x/webgis-residuos/settings/secrets/actions),
usa **New repository secret** para guardar el valor de `CLOUDFLARE_API_TOKEN`.
Al crear el token en Cloudflare, asigna **Workers Scripts · Edit** y **D1 · Edit**
solo para la cuenta de la presentación. El sitio consulta la muestra a través del Worker interno
`bagua-master-datos`. Para renovar la muestra desde PostgreSQL se usa el comando
local `npm run publicar:web`.

## Desarrollo

Después de preparar la base migrada de desarrollo y los recursos locales necesarios:

```sh
npm run db:dev
npm run dev
```

Frontend http://localhost:5173; API http://127.0.0.1:3000/api/health.
Vite redirige `/api` al backend. El override `db:dev` publica PostgreSQL solamente en
localhost para el backend nativo. Para restablecer el aislamiento, ejecutar
`docker compose up -d --force-recreate database` sin el override.

`VITE_MAP_STYLE_URL` configura exclusivamente el fondo del **visor histórico**
(OpenFreeMap Positron por defecto). En desarrollo se define en `frontend/.env`;
en Docker, en `.env` raíz. Reiniciar Vite o reconstruir frontend para aplicar cambios.
Las variables Vite son públicas y se fijan al compilar; ese fondo requiere Internet
y conserva atribución. BAGUA MASTER utiliza Overture y recursos locales: esta
variable no autoriza sustituir su base cartográfica.

[Configuración y resolución de fallos](docs/configuration.md).

## Calidad

```sh
npm run check
npx playwright install chromium
```

Contra una copia Compose local/test habilitada, con los fixtures y recursos que
requiera la suite seleccionada, en PowerShell:

```powershell
$env:PLAYWRIGHT_BASE_URL = 'http://127.0.0.1:8080'
npm run test:e2e
```

Playwright contiene recorridos de escritorio, tablet y móvil. Las suites nuevas
comprueban el destino de fixtures antes de escribir; algunas conservan registros
`E2E-*` para auditoría, por lo que no se promete limpieza automática universal.
Sin `PLAYWRIGHT_BASE_URL` inicia Vite/Express y requiere base migrada/configurada.
Las pruebas del legado necesitan DEMO; las municipales, además `import:municipal`, y
`second-pass.spec.ts`, `import:segunda-pasada`. Capturas en `artifacts/screenshots`, trazas en `test-results`.

## Organización y límites

`frontend/`: React, MapLibre, Query, formularios y UI. `backend/`: Express, pg,
validación, transacciones y OpenAPI. `database/`: migraciones y seed independiente.
`infrastructure/`: Docker y Nginx. `docs/`: decisiones y validación breve.

La gestión actual contiene sesiones, roles técnicos provisionales, entregas,
reportes e importación CSV/JSON. Su existencia en código no acredita reglas
institucionales aprobadas ni integración del padrón real. El alcance probado y los
pendientes están en el avance único; los informes antiguos conservan su fecha.
El despliegue institucional requiere datos/autorizaciones, permisos, operación y
aceptación municipal. No se han añadido microservicios ni infraestructura extra.

[Arquitectura](docs/architecture.md) · [Configuración](docs/configuration.md) ·
[BAGUA MASTER](docs/bagua-master.md) ·
[Datos DEMO y fuentes](database/demo/README.md) · [Validación](docs/validation.md).
