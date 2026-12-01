import { readFile, writeFile } from 'node:fs/promises';

export async function stageField(directory, payload, today) {
  const { items } = JSON.parse(
    await readFile(new URL('operacion/programaciones.json', directory), 'utf8'),
  );
  const predios = new Map(payload.predios.map((p) => [p.id, p]));
  const services = new Map(payload.servicios.map((s) => [s.codigo, s.id]));
  for (const servicio of ['organicos', 'reciclables']) {
    const serviceId = services.get(`SIM-${servicio.toUpperCase()}`);
    const programs = items.filter((p) => p.servicio === servicio);
    const date = new Date(`${today}T12:00:00Z`);
    let scheduled = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const day = date.getUTCDay() || 7;
      scheduled = programs.filter((p) => p.dias.includes(day));
      if (scheduled.length) break;
      date.setUTCDate(date.getUTCDate() - 1);
    }
    if (!scheduled.length) throw new Error(`No hay una programación de ensayo de ${servicio}.`);
    const fecha = date.toISOString().slice(0, 10);
    const response = await fetch(
      `http://127.0.0.1:8080/api/gestion/campo?${new URLSearchParams({ servicio, fecha })}`,
      {
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok)
      throw new Error(`Campo ${servicio}: la fuente local devolvió HTTP ${response.status}.`);
    const { participantes } = await response.json();
    const programIds = new Set(scheduled.map((p) => p.id));
    const rows = participantes.flatMap(({ predioId, participacionId, programa, horaEstimada }) => {
      const p = predios.get(predioId);
      const active = p?.datos.participaciones.some(
        (a) => a.id === participacionId && a.servicio_id === serviceId,
      );
      if (!active || !programIds.has(programa)) return [];
      const visits = p.datos.visitas.filter(
        (v) => !v.anulada && v.participacion_id === participacionId,
      );
      const visit = visits.find((v) => v.fecha === fecha);
      return [
        {
          predioId,
          programa,
          participacionId,
          direccion: p.direccion,
          sector: p.sector,
          horaEstimada,
          predioCodigo: p.codigo,
          resultado: visit?.resultado ?? null,
          historial: visits
            .filter((v) => v.fecha < fecha)
            .slice(0, 6)
            .map((v) => v.resultado),
        },
      ];
    });
    await writeFile(
      new URL(`campo-${servicio}.json`, directory),
      JSON.stringify({ fecha, programas: scheduled, participantes: rows }),
    );
  }
}
