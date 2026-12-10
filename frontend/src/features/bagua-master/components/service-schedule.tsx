import type { ServiceAtPoint, ServiceNotice } from '../types';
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

export function ServiceSchedule({
  services,
  loading,
  compact,
}: {
  services: ServiceAtPoint[] | undefined;
  loading?: boolean;
  compact?: boolean;
}) {
  if (loading) return <p className="bm-horario-vacio">Consultando el horario…</p>;
  if (!services?.length)
    return (
      <p className="bm-horario-vacio">
        Ninguna ruta programada pasa a menos de 80 m de este punto.
      </p>
    );
  const notices = [
    ...new Map(services.flatMap((s) => s.avisos ?? []).map((n) => [n.id, n])).values(),
  ];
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
              <small>
                {n.desde === n.hasta
                  ? shortDate(n.desde)
                  : `${shortDate(n.desde)} – ${shortDate(n.hasta)}`}
              </small>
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
