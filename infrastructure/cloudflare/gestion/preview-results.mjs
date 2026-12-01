function group(map, key, initial) {
  if (!map.has(key)) map.set(key, initial);
  return map.get(key);
}

export function previewResults({ predios, servicios }, today) {
  const start = new Date(`${today}T12:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 6);
  const periodo = { desde: start.toISOString().slice(0, 10), hasta: today };
  const inPeriod = ({ fecha, anulada }) => !anulada && fecha >= periodo.desde && fecha <= today;
  const byService = new Map(
    servicios.map(({ id, codigo, nombre }) => [
      id,
      {
        codigo,
        nombre,
        inscritos: 0,
        visitas: 0,
        conEntrega: 0,
        ausentes: 0,
        porQr: 0,
        hogaresConEntrega: 0,
        kg: 0,
      },
    ]),
  );
  const months = new Map();
  const sectors = new Map();
  const materials = new Map();
  for (const { datos } of predios) {
    const households = new Map();
    const sectorParticipants = new Set();
    for (const p of datos.participaciones) {
      if (p.desde <= today && (!p.hasta || p.hasta >= today))
        byService.get(p.servicio_id).inscritos += 1;
    }
    for (const v of datos.visitas.filter(inPeriod)) {
      const service = byService.get(v.servicio_id);
      const { codigo } = service;
      const mes = v.fecha.slice(0, 7);
      const month = group(months, `${mes}/${codigo}`, {
        mes,
        codigo,
        visitas: 0,
        conEntrega: 0,
        kg: 0,
      });
      const sector = v.sector ?? 'Sin sector';
      const sectorKey = JSON.stringify([sector, codigo]);
      const sectorRow = group(sectors, sectorKey, {
        sector,
        codigo,
        visitas: 0,
        conEntrega: 0,
        participantes: 0,
      });
      service.visitas += 1;
      month.visitas += 1;
      sectorRow.visitas += 1;
      if (v.origen === 'qr') service.porQr += 1;
      if (v.resultado === 'ausente') service.ausentes += 1;
      if (v.resultado === 'entrego') {
        service.conEntrega += 1;
        month.conEntrega += 1;
        sectorRow.conEntrega += 1;
        households.set(v.participacion_id, v.servicio_id);
      }
      const participantKey = JSON.stringify([sectorKey, v.participacion_id]);
      if (!sectorParticipants.has(participantKey)) {
        sectorRow.participantes += 1;
        sectorParticipants.add(participantKey);
      }
    }
    for (const id of households.values()) byService.get(id).hogaresConEntrega += 1;
    for (const e of datos.entregas.filter(inPeriod)) {
      const service = byService.get(e.servicio_id);
      const kg = e.unidad === 'kg' ? Number(e.cantidad) : 0;
      service.kg += kg;
      const mes = e.fecha.slice(0, 7);
      group(months, `${mes}/${service.codigo}`, {
        mes,
        codigo: service.codigo,
        visitas: 0,
        conEntrega: 0,
        kg: 0,
      }).kg += kg;
      if (e.visita_id) {
        const material = group(materials, e.material, {
          material: e.material,
          entregas: 0,
          medidas: 0,
          kg: 0,
        });
        material.entregas += 1;
        if (e.cantidad !== null) material.medidas += 1;
        material.kg += kg;
      }
    }
  }
  return {
    periodo,
    servicios: [...byService.values()].filter(({ visitas }) => visitas > 0),
    meses: [...months.values()].sort(
      (a, b) => a.mes.localeCompare(b.mes) || a.codigo.localeCompare(b.codigo),
    ),
    sectores: [...sectors.values()],
    materiales: [...materials.values()].sort((a, b) => b.kg - a.kg),
    valorizacion: [],
    valorizacionMeses: [],
  };
}
