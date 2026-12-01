import { mkdir, writeFile } from 'node:fs/promises';

const origin = 'http://127.0.0.1:8080/api/gestion';
const environment = await fetch(`${origin}/entorno`);
if (!environment.ok || !(await environment.json()).fixturesPermitidos)
  throw new Error('La presentación requiere una fuente local de pruebas.');

const snapshotDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(
  new Date(),
);
const dates = Array.from({ length: 14 }, (_, index) => {
  const day = new Date(`${snapshotDate}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - index);
  return day.toISOString().slice(0, 10);
});
const directory = new URL('../../dist/cloudflare/assets/ensayo/operacion/', import.meta.url);
const names = {
  convencional: 'Recolección convencional',
  comercial: 'Recolección comercial',
  organicos: 'Orgánicos',
  reciclables: 'Reciclables',
};

await mkdir(directory, { recursive: true });
const scheduleResponse = await fetch(`${origin}/programaciones`, {
  signal: AbortSignal.timeout(10_000),
});
if (!scheduleResponse.ok) throw new Error('No se pudo consultar la programación local.');
const schedule = await scheduleResponse.json();
const controlPoints = new Map();
for (const fecha of dates.slice(0, 7)) {
  const response = await fetch(`${origin}/ruta/dia?fecha=${fecha}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`No se pudieron leer los puntos programados para ${fecha}.`);
  const { programas } = await response.json();
  for (const program of programas) {
    // Solo puntos de control de la programación. La ejecución contiene datos del chofer.
    controlPoints.set(
      program.id,
      program.puntos.map(({ id, orden, nombre, hora, lon, lat }) => ({
        id,
        orden,
        nombre,
        hora,
        lon,
        lat,
      })),
    );
  }
}
const programs = schedule.items
  .filter(({ id }) =>
    /^PRG-(?:ORG|(?:1001|2001|2002)-(?:CONV|REC)|(?:2026|PRIM)-CONV|RUTAS-COM)$/.test(id),
  )
  .map(
    ({
      id,
      ruta,
      rutaNombre,
      color,
      servicio,
      nombre,
      dias,
      horaInicio,
      horaFin,
      sectores,
      puntos,
    }) => ({
      id,
      ruta,
      rutaNombre,
      color,
      servicio,
      nombre,
      dias,
      horaInicio,
      horaFin,
      sectores,
      puntos,
      puntosControl: controlPoints.get(id) ?? [],
      vehiculo: 'Vehículo de ensayo',
      vehiculoPlaca: null,
      operador: 'Equipo de ensayo',
      cambios: [],
    }),
  );
if (!programs.length) throw new Error('La simulación local no tiene programaciones.');
await writeFile(new URL('programaciones.json', directory), JSON.stringify({ items: programs }));
for (const fecha of dates) {
  const response = await fetch(`${origin}/operacion/dia?fecha=${fecha}`, {
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Tablero local: HTTP ${response.status} para ${fecha}`);
  const day = await response.json();
  // Exportar solo campos necesarios para la vista. Omitir nombres, posiciones de
  // vehículos, avisos, placas, observaciones e identificadores de ejecución originales.
  const { rutas, semana, visitas } = day;
  const snapshot = {
    fecha,
    hoy: snapshotDate,
    desde: dates.at(-1),
    hasta: snapshotDate,
    alertas: [],
    avisos: [],
    semana: semana.filter((row) => row.fecha >= dates.at(-1)),
    visitas: visitas.map(({ visitas }) => ({ visitas })),
    rutas: rutas.map((row, index) => {
      if (!/^[a-zA-Z0-9_-]+$/.test(row.ruta) || !Object.hasOwn(names, row.servicio))
        throw new Error('Ruta o servicio inesperados en la muestra.');
      const {
        ruta,
        color,
        servicio,
        horaInicio,
        horaFin,
        puntos,
        estado,
        salida,
        atrasoSalida,
        ultimoOrden,
        ultimoMomento,
        ultimoAtraso,
        pasados,
        llegadas,
        llegada,
        tickets,
        netoKg,
        situacion,
      } = row;
      return {
        ruta,
        color,
        servicio,
        horaInicio,
        horaFin,
        puntos,
        estado,
        salida,
        atrasoSalida,
        ultimoOrden,
        ultimoMomento,
        ultimoAtraso,
        pasados,
        llegadas,
        llegada,
        tickets,
        netoKg,
        situacion,
        id: `muestra-${fecha}-${index}`,
        ejecucionId: row.ejecucionId ? `recorrido-${index}` : null,
        nombre: `${names[servicio]} · Ruta ${ruta}`,
        vehiculo: 'Vehículo de ensayo',
        sectores: [],
        ultimoPunto: ultimoOrden ? `Punto ${ultimoOrden}` : null,
        lon: null,
        lat: null,
      };
    }),
  };
  await writeFile(new URL(`${fecha}.json`, directory), JSON.stringify(snapshot));
  if (fecha === snapshotDate)
    await writeFile(new URL('actual.json', directory), JSON.stringify(snapshot));
}
console.log(
  `Tablero de ensayo preparado hasta ${snapshotDate}, con ${programs.length} programaciones.`,
);
