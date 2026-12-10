import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Sheet } from '@/features/product/sheet';
import type { ServiceAtPoint, ServiceKind, ServiceNotice } from '../types';
import { SERVICE_COLOR, SERVICE_LABEL, formatDays } from './service-format';
import './service-schedule.css';

// Modalidad, días y turno de recolección por punto, con avisos temporales aplicables.
const NOTICE_LABEL: Record<ServiceNotice['tipo'], string> = {
  suspension: 'Sin servicio',
  cambio_horario: 'Cambio de horario',
  informativo: 'Aviso',
};
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat('es-PE', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${iso}T12:00:00Z`));

function noticeDates(notice: ServiceNotice) {
  return notice.desde === notice.hasta
    ? shortDate(notice.desde)
    : `${shortDate(notice.desde)} – ${shortDate(notice.hasta)}`;
}

function RecordSchedule({
  services,
  notices,
}: {
  services: ServiceAtPoint[];
  notices: ServiceNotice[];
}) {
  const [selectedNotice, setSelectedNotice] = useState<ServiceNotice | null>(null);
  const byService = new Map<ServiceKind, ServiceAtPoint[]>();
  for (const service of services) {
    const routes = byService.get(service.servicio);
    if (routes) routes.push(service);
    else byService.set(service.servicio, [service]);
  }

  return (
    <>
      {notices.length > 0 && (
        <ul className="bm-schedule-notices" data-testid="bm-avisos">
          {notices.map((notice) => (
            <li
              key={notice.id}
              className={notice.tipo === 'suspension' ? 'is-suspension' : undefined}
            >
              <CalendarClock size={18} aria-hidden="true" />
              <div>
                <strong>{notice.titulo}</strong>
                <small>
                  {notice.tipo === 'suspension' ? 'Suspensión · ' : ''}
                  {noticeDates(notice)}
                </small>
                {notice.tipo === 'suspension' && <p>{notice.mensaje}</p>}
              </div>
              {notice.tipo !== 'suspension' && (
                <button
                  type="button"
                  className="pr-link-button"
                  onClick={() => setSelectedNotice(notice)}
                >
                  Leer aviso
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="bm-schedule-groups" data-testid="bm-horario">
        {[...byService].map(([kind, routes]) => (
          <section key={kind} className="bm-schedule-group" aria-label={SERVICE_LABEL[kind]}>
            <h3>
              <span
                className="bm-horario-tipo"
                style={{ background: SERVICE_COLOR[kind] }}
                aria-hidden="true"
              />
              {SERVICE_LABEL[kind]}
            </h3>
            <ul>
              {routes.map((route) => (
                <li key={route.id}>
                  <span>{formatDays(route.dias)}</span>
                  <strong>
                    {route.horaInicio}–{route.horaFin}
                  </strong>
                  <small>{route.rutaNombre.split(' · ')[0]}</small>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Sheet
        open={Boolean(selectedNotice)}
        title={selectedNotice?.titulo ?? 'Aviso de recolección'}
        description="Información del aviso seleccionado."
        onClose={() => setSelectedNotice(null)}
      >
        {selectedNotice && (
          <>
            <p>{noticeDates(selectedNotice)}</p>
            <p>{selectedNotice.mensaje}</p>
          </>
        )}
      </Sheet>
    </>
  );
}

export function ServiceSchedule({
  services,
  loading,
  compact,
  grouped,
}: {
  services: ServiceAtPoint[] | undefined;
  loading?: boolean;
  compact?: boolean;
  grouped?: boolean;
}) {
  if (loading) return <p className="bm-horario-vacio">Consultando el horario…</p>;
  if (!services?.length)
    return (
      <p className="bm-horario-vacio">
        {grouped
          ? 'Sin horario de recolección para esta ubicación.'
          : 'Ninguna ruta programada pasa a menos de 80 m de este punto.'}
      </p>
    );
  const notices = [
    ...new Map(services.flatMap((s) => s.avisos ?? []).map((n) => [n.id, n])).values(),
  ];
  if (grouped) return <RecordSchedule services={services} notices={notices} />;
  // Una fila por servicio y día de paso; si dos rutas cubren lo mismo se muestran ambas.
  return (
    <>
      {notices.length > 0 && (
        <ul className="bm-avisos" data-testid="bm-avisos">
          {notices.map((n) => (
            <li key={n.id} className={n.tipo === 'suspension' ? 'is-suspension' : ''}>
              <strong>
                {NOTICE_LABEL[n.tipo]} · {n.titulo}
              </strong>
              {!compact && <span>{n.mensaje}</span>}
              <small>{noticeDates(n)}</small>
            </li>
          ))}
        </ul>
      )}
      <ul className={`bm-horario ${compact ? 'is-compact' : ''}`} data-testid="bm-horario">
        {services.map((s) => {
          return (
            <li key={s.id}>
              <span
                className="bm-horario-tipo"
                style={{ background: SERVICE_COLOR[s.servicio] }}
                aria-hidden="true"
              />
              <div className="bm-horario-cuerpo">
                <strong>
                  {SERVICE_LABEL[s.servicio]}
                  <span className="bm-horario-ruta">{s.rutaNombre.split(' · ')[0]}</span>
                </strong>
                <span>
                  {formatDays(s.dias)} · {s.horaInicio}–{s.horaFin}
                </span>
                {!compact && (
                  <span className="bm-horario-nota">Turno programado de recolección</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
