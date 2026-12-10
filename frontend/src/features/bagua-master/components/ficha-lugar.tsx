import { useEffect, useRef, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { Map as MapLibreMap, Marker as MarkerType } from 'maplibre-gl';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usesCloudflareSession } from '@/config/env';
import { management, showDay, type Detail, type User } from '@/features/gestion/api';
import { ApiError } from '@/lib/api';
import { workInset } from '@/features/product/workspace/workspace-context';
import type { ServiceAtPoint, ServiceKind } from '../types';
import { formatDays, nextPass, SERVICE_COLOR } from './service-format';
import { ActivityComposer } from './activity-composer';
import { SpatialHighlight } from './predio-spatial-links';
import './ficha-lugar.css';

// Ubicar un predio o una persona en un solo paso: el mapa va al lugar y una sola ficha dice lo
// que importa (dónde, quién, cuándo pasa el camión y qué hace este predio), sin pestañas ni
// fichas que llevan a otras fichas. El detalle completo queda en el expediente.

const KIND: Record<ServiceKind, string> = {
  convencional: 'Basura común',
  organicos: 'Orgánicos',
  reciclables: 'Reciclables',
  comercial: 'Comercial',
};
const ROLE: Record<string, string> = {
  contribuyente: 'Contribuyente',
  arrendatario: 'Inquilino',
  responsable_servicio: 'Encargado del servicio',
  ocupante: 'Ocupante',
  responsable: 'Responsable',
};
const role = (tipo: string) => ROLE[tipo] ?? tipo.replace(/_/g, ' ');
const year = (iso: string) => iso.slice(0, 4);

interface Visit {
  id: string;
  fecha: string;
  resultado: 'entrego' | 'no_entrego' | 'ausente';
  kg: number;
}
interface Program {
  id: string;
  servicio: string;
  servicioCodigo: string;
  desde: string;
  habitantes: number | null;
  establecimiento: string | null;
  visitas: number;
  entregas: number;
  ultimaVisita: string | null;
  kg: number;
  recientes: Visit[];
}
interface Operation {
  horarios: ServiceAtPoint[];
  participaciones: Program[];
}

/** «hoy», «ayer», «hace 3 días» o la fecha. */
function when(day: string) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const diff = Math.round(
    (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day.slice(0, 10)}T12:00:00Z`)) / 86_400_000,
  );
  if (diff === 0) return 'hoy';
  if (diff === 1) return 'ayer';
  if (diff > 1 && diff < 7) return `hace ${diff} días`;
  return showDay(day);
}
const kg = (value: number) =>
  `${value.toLocaleString('es-PE', { maximumFractionDigits: value < 10 ? 1 : 0 })} kg`;

/** Margen de cámara: la ficha flota a la derecha (o abajo en el celular). */
function padding(map: MapLibreMap) {
  const narrow = window.matchMedia('(max-width: 767px)').matches;
  return narrow
    ? { top: 40, left: 30, right: 60, bottom: Math.round(map.getContainer().clientHeight * 0.55) }
    : { top: 60, left: workInset('left') + 60, right: 440, bottom: 60 };
}

/** Marcadores de uno o varios predios; encuadra el mapa en ellos. */
function usePins(map: MapLibreMap | null, points: [number, number][], active: number | null) {
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (!map || !points.length) return;
    let disposed = false;
    const markers: MarkerType[] = [];
    void import('maplibre-gl').then(({ Marker, LngLatBounds }) => {
      if (disposed) return;
      points.forEach((point, index) => {
        const element = document.createElement('div');
        element.className = `bm-predio-marker${active === null || active === index ? '' : ' is-muted'}`;
        element.setAttribute('aria-hidden', 'true');
        markers.push(new Marker({ element }).setLngLat(point).addTo(map));
      });
      if (points.length === 1)
        map.flyTo({ center: points[0]!, zoom: 18, duration: 700, padding: padding(map) });
      else {
        const bounds = new LngLatBounds(points[0]!, points[0]!);
        points.forEach((p) => bounds.extend(p));
        map.fitBounds(bounds, { padding: padding(map), maxZoom: 17.5, duration: 800 });
      }
    });
    return () => {
      disposed = true;
      markers.forEach((m) => m.remove());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- los puntos se comparan por su clave
  }, [map, key, active]);
}

function Shell({
  label,
  title,
  subtitle,
  back,
  onClose,
  footer,
  children,
}: {
  label: string;
  title: string;
  subtitle?: string;
  back?: { label: string; go: () => void };
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <aside
      className="bm-predio-inspector fl"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <header className="fl-head">
        {back && (
          <button type="button" className="fl-back" onClick={back.go}>
            <ChevronLeft size={15} aria-hidden="true" /> {back.label}
          </button>
        )}
        <div className="fl-title">
          <h2 ref={heading} tabIndex={-1}>
            {title}
          </h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={`Cerrar ${label}`}>
          <X size={18} aria-hidden="true" />
        </Button>
      </header>
      <div className="fl-body">{children}</div>
      {footer && <footer className="fl-foot">{footer}</footer>}
    </aside>
  );
}

function Message({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const denied = error instanceof ApiError && error.status === 401;
  return (
    <div className="fl-sec" role="alert">
      <p>
        {denied
          ? 'Ingresa para ver esta ficha.'
          : error instanceof ApiError && error.status === 404
            ? 'No se encontró. Vuelve a buscar.'
            : 'No se pudo cargar. Inténtalo otra vez.'}
      </p>
      {denied ? (
        <Link to="/bagua-master/padron">Ingresar</Link>
      ) : (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Reintentar
        </Button>
      )}
    </div>
  );
}

export function FichaPredio({
  id,
  map,
  onClose,
  onPersona,
  back,
}: {
  id: string;
  map: MapLibreMap | null;
  onClose: () => void;
  onPersona: (personaId: string) => void;
  back?: { label: string; go: () => void };
}) {
  const [composing, setComposing] = useState(false);
  const [saved, setSaved] = useState(false);
  const detail = useQuery({
    queryKey: ['gestion', 'inspector', id],
    queryFn: ({ signal }) => management<Detail>(`/predios/${id}`, 'GET', undefined, signal),
    retry: false,
  });
  const operation = useQuery({
    queryKey: ['gestion', 'operacion', id],
    queryFn: ({ signal }) =>
      management<Operation>(`/predios/${id}/operacion`, 'GET', undefined, signal),
    retry: false,
  });
  const units = useQuery({
    queryKey: ['gestion', 'unidades', id],
    queryFn: () =>
      management<{ items: { id: string; codigo: string; nombre: string; activa: boolean }[] }>(
        `/predios/${id}/unidades`,
      ),
    enabled: detail.isSuccess,
    retry: false,
  });
  const session = useQuery({
    queryKey: ['gestion', 'sesion'],
    queryFn: () => management<User>('/sesion'),
    retry: false,
  });
  const p = detail.data?.predio;
  const point = p?.ubicacion?.coordinates;
  usePins(map, point && p?.estado_ubicacion !== 'conflictiva' ? [point] : [], null);

  const [street, ...rest] = (p?.direccion ?? '').split(' · ');
  const people = detail.data?.personasPermitidas ? detail.data.personas : [];
  const programs = operation.data?.participaciones ?? [];
  const residents = programs.find((x) => x.habitantes)?.habitantes;
  const schedule = operation.data?.horarios ?? [];
  const upcoming = schedule
    .map((h) => ({ h, next: nextPass(h.dias, h.horaFin) }))
    .filter((x) => x.next)
    .sort((a, b) => order(a.next!) - order(b.next!))[0];
  const notices = [
    ...new Map(schedule.flatMap((h) => h.avisos ?? []).map((a) => [a.id, a])).values(),
  ];
  const canRegister =
    !usesCloudflareSession &&
    session.isSuccess &&
    session.data.rol !== 'consulta' &&
    !p?.archivado &&
    !!detail.data;

  return (
    <Shell
      label="ficha del predio"
      title={p ? street! : 'Buscando el predio…'}
      subtitle={p ? [p.uso, p.sector, ...rest].filter(Boolean).join(' · ') || undefined : undefined}
      back={back}
      onClose={onClose}
      footer={
        p && !composing ? (
          <>
            {canRegister && (
              <Button onClick={() => setComposing(true)} className="fl-primary">
                Registrar entrega
              </Button>
            )}
            <Link to={`/bagua-master/padron/predio/${id}`} className="fl-link">
              Abrir expediente completo <ChevronRight size={14} aria-hidden="true" />
            </Link>
          </>
        ) : undefined
      }
    >
      {p && !usesCloudflareSession && (
        <SpatialHighlight id={id} map={map} suspended={false} autoLocate={!point} />
      )}
      {detail.isError ? (
        <Message error={detail.error} onRetry={() => void detail.refetch()} />
      ) : !p || !detail.data ? (
        <p className="fl-sec fl-muted" role="status">
          Cargando…
        </p>
      ) : composing ? (
        <div className="fl-sec">
          <ActivityComposer
            data={detail.data}
            onClose={() => setComposing(false)}
            onSaved={() => {
              setComposing(false);
              setSaved(true);
              void operation.refetch();
            }}
          />
        </div>
      ) : (
        <>
          {p.archivado && <p className="fl-flag">Predio archivado · solo consulta</p>}
          {saved && (
            <p className="fl-flag is-ok" role="status">
              Entrega guardada.
            </p>
          )}

          <section className="fl-sec" aria-labelledby="fl-quien">
            <h3 id="fl-quien">Quién</h3>
            {!detail.data.personasPermitidas ? (
              <p className="fl-muted">Tu perfil no muestra nombres de personas.</p>
            ) : !people.length ? (
              <p className="fl-muted">Sin personas registradas.</p>
            ) : (
              <ul className="fl-list">
                {people.map((person) => (
                  <li key={person.id}>
                    <button
                      type="button"
                      onClick={() => onPersona(person.persona_id)}
                      aria-label={`Consultar persona ${person.nombre}`}
                    >
                      <span>
                        <strong>{person.nombre}</strong>
                        <small>
                          {role(person.tipo)} desde {year(person.desde)}
                        </small>
                      </span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {residents ? <p className="fl-muted">{residents} personas viven aquí.</p> : null}
          </section>

          <section className="fl-sec" aria-labelledby="fl-camion">
            <h3 id="fl-camion">El camión pasa</h3>
            {usesCloudflareSession ? (
              <Link to="/bagua-master/operacion?vista=programacion" className="fl-link">
                Consultar programación de rutas
              </Link>
            ) : operation.isPending ? (
              <p className="fl-muted">Cargando…</p>
            ) : !schedule.length ? (
              <p className="fl-muted">Ninguna ruta registrada pasa por aquí.</p>
            ) : (
              <>
                {upcoming && (
                  <p className="fl-next">
                    Próxima vez: <strong>{upcoming.next}</strong>, hacia las{' '}
                    <strong>{hour(upcoming.h)}</strong> ({KIND[upcoming.h.servicio].toLowerCase()})
                  </p>
                )}
                <ul className="fl-schedule">
                  {groupSchedule(schedule).map((group) => (
                    <li key={group.kind}>
                      <span
                        className="fl-dot"
                        style={{ background: SERVICE_COLOR[group.kind] }}
                        aria-hidden="true"
                      />
                      <strong>{KIND[group.kind]}</strong>
                      <span className="fl-slots">
                        {group.slots.map((slot) => (
                          <span key={slot.days}>
                            {slot.days} <b>{slot.hours.join(' y ')}</b>
                          </span>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
                {notices.map((n) => (
                  <p key={n.id} className="fl-notice">
                    <strong>{n.titulo}</strong>
                  </p>
                ))}
              </>
            )}
          </section>

          {usesCloudflareSession && operation.isError && (
            <p className="fl-muted" role="alert">
              No se pudo cargar el historial de visitas.
            </p>
          )}

          {programs.map((program) => (
            <section className="fl-sec" key={program.id}>
              <h3>
                {program.servicioCodigo.includes('ORG') ? 'Separa orgánicos' : program.servicio}
              </h3>
              <p>
                Desde {showDay(program.desde)} · entregó en <strong>{program.entregas}</strong> de{' '}
                {program.visitas} visitas · {kg(program.kg)} en total.
              </p>
              {program.recientes[0] && (
                <p className="fl-muted">
                  Última visita {when(program.recientes[0].fecha)}:{' '}
                  {program.recientes[0].resultado === 'entrego'
                    ? `entregó ${kg(program.recientes[0].kg)}`
                    : program.recientes[0].resultado === 'ausente'
                      ? 'no había nadie'
                      : 'no entregó'}
                  .
                </p>
              )}
            </section>
          ))}

          {units.data && units.data.items.length > 0 && (
            <section className="fl-sec" aria-labelledby="fl-unidades">
              <h3 id="fl-unidades">Dentro del predio</h3>
              <ul className="fl-list">
                {units.data.items.map((unit) => (
                  <li key={unit.id}>
                    <Link
                      to={`?predio=${id}&unidad=${unit.id}`}
                      aria-label={`Consultar unidad ${unit.codigo} del predio ${p.codigo}`}
                    >
                      <span>
                        <strong>{unit.nombre}</strong>
                        <small>{unit.activa ? unit.codigo : `${unit.codigo} · inactiva`}</small>
                      </span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="fl-code">Código {p.codigo}</p>
        </>
      )}
    </Shell>
  );
}

const hour = (h: ServiceAtPoint) => `${h.horaInicio}–${h.horaFin}`;

/** Agrupa los horarios por servicio y, dentro de cada uno, por días: «Lun · Mié · Vie 08:15 y 12:40». */
function groupSchedule(schedule: ServiceAtPoint[]) {
  const groups = new Map<ServiceKind, Map<string, string[]>>();
  for (const h of [...schedule].sort((a, b) => hour(a).localeCompare(hour(b)))) {
    const byDays = groups.get(h.servicio) ?? new Map<string, string[]>();
    const days = formatDays(h.dias);
    const hours = byDays.get(days) ?? [];
    if (!hours.includes(hour(h))) hours.push(hour(h));
    byDays.set(days, hours);
    groups.set(h.servicio, byDays);
  }
  return [...groups].map(([kind, byDays]) => ({
    kind,
    slots: [...byDays].map(([days, hours]) => ({ days, hours })),
  }));
}
const order = (next: string) => (next === 'hoy' ? 0 : next === 'mañana' ? 1 : 2);

interface PersonLinks {
  persona: { id: string; nombre: string; tipo: string; documento: string | null };
  vinculos: {
    id: string;
    tipo: string;
    desde: string;
    hasta: string | null;
    predio_id: string;
    direccion: string;
    sector: string | null;
    archivado: boolean;
  }[];
}

export function FichaPersona({
  id,
  map,
  onClose,
  onPredio,
}: {
  id: string;
  map: MapLibreMap | null;
  onClose: () => void;
  /** `back`: false cuando la persona tiene un solo predio (no hay a qué volver). */
  onPredio: (predioId: string, back?: boolean) => void;
}) {
  const query = useQuery({
    queryKey: ['gestion', 'persona-vinculos', id],
    queryFn: ({ signal }) =>
      management<PersonLinks>(`/personas/${id}/predios`, 'GET', undefined, signal),
    retry: false,
  });
  const links = (query.data?.vinculos ?? []).filter((v) => !v.hasta);
  const predios = [...new Map(links.map((v) => [v.predio_id, v])).values()];
  const only = query.isSuccess && predios.length === 1 ? predios[0]!.predio_id : null;
  useEffect(() => {
    if (only) onPredio(only, false);
  }, [only, onPredio]);
  const details = useQueries({
    queries: predios.slice(0, 20).map((v) => ({
      queryKey: ['gestion', 'inspector', v.predio_id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        management<Detail>(`/predios/${v.predio_id}`, 'GET', undefined, signal),
      retry: false,
    })),
  });
  const points = details
    .map((d) => d.data?.predio.ubicacion?.coordinates)
    .filter((c): c is [number, number] => !!c);
  usePins(map, points, null);
  const person = query.data?.persona;
  const doc = person?.documento
    ? `${person.tipo === 'juridica' ? 'RUC' : 'DNI'} ${person.documento}`
    : null;

  return (
    <Shell
      label="ficha de la persona"
      title={person?.nombre ?? 'Buscando a la persona…'}
      subtitle={
        person
          ? [doc, predios.length === 1 ? '1 predio' : `${predios.length} predios`]
              .filter(Boolean)
              .join(' · ')
          : undefined
      }
      onClose={onClose}
      footer={
        person ? (
          <Link to={`/bagua-master/padron/persona/${id}`} className="fl-link">
            Abrir expediente completo <ChevronRight size={14} aria-hidden="true" />
          </Link>
        ) : undefined
      }
    >
      {query.isError ? (
        <Message error={query.error} onRetry={() => void query.refetch()} />
      ) : !person ? (
        <p className="fl-sec fl-muted" role="status">
          Cargando…
        </p>
      ) : (
        <section className="fl-sec" aria-labelledby="fl-predios">
          <h3 id="fl-predios">{predios.length === 1 ? 'Su predio' : 'Sus predios'}</h3>
          {!predios.length ? (
            <p className="fl-muted">No tiene predios vigentes.</p>
          ) : (
            <ul className="fl-list">
              {predios.map((v) => (
                <li key={v.predio_id}>
                  <button type="button" onClick={() => onPredio(v.predio_id)}>
                    <span>
                      <strong>{v.direccion.split(' · ')[0]}</strong>
                      <small>
                        {[role(v.tipo), v.sector, v.archivado ? 'archivado' : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {predios.length > 1 && (
            <p className="fl-muted">Todos están marcados en el mapa. Toca uno para ver su ficha.</p>
          )}
        </section>
      )}
    </Shell>
  );
}
