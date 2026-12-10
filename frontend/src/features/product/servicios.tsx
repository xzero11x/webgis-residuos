import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, MapPin, Recycle, Sprout, Truck, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { management, showDay, type User } from '@/features/gestion/api';
import { Avisos } from '@/features/operacion/avisos';
import { Programacion, type Programa } from '@/features/operacion/programacion';
import { daysText, limaToday, type Aviso } from '@/features/operacion/tipos';
import { Empadronar } from '@/features/padron/empadronar';
import { ImportarPadron } from '@/features/padron/importar-padron';
import { Sheet } from './sheet';
import { useSession } from './use-session';
import { ResultadosParticipacion } from './spaces';
import { usesCloudflareSession } from '@/config/env';
import { useBaguaMasterRoutes } from '@/features/bagua-master/hooks/use-bagua-master';
import '@/features/operacion/supervisor.css';

const base = '/bagua-master/servicios';
const modes = [
  { slug: 'no-aprovechables', label: 'No aprovechables', Icon: Truck, type: null },
  { slug: 'aprovechables', label: 'Aprovechables', Icon: Recycle, type: 'reciclables' },
  { slug: 'organicos', label: 'Orgánicos', Icon: Sprout, type: 'organicos' },
] as const;
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
const routeMap = (p: Programa) =>
  `/bagua-master/mapa?explorar=rutas&ruta=${encodeURIComponent(p.ruta)}`;
const routeLink = (slug: string, p: Programa) => `${base}/${slug}/${encodeURIComponent(p.id)}`;
const modeFor = (p: Programa) => modes.find((m) => m.type === p.servicio) ?? modes[0];
const time = (p: Programa) => `${p.horaInicio}–${p.horaFin}`;

export function ServiciosMvp() {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState(false);
  const [creating, setCreating] = useState(false);
  const session = useSession();
  const [slug, id] = pathname.slice(base.length + 1).split('/');
  const mode = modes.find((m) => m.slug === slug);
  const today = limaToday();
  const date = params.get('fecha') || today;
  const programs = useQuery({
    queryKey: ['gestion', 'programaciones', date],
    queryFn: ({ signal }) =>
      management<{ items: Programa[] }>(
        `/programaciones?fecha=${encodeURIComponent(date)}`,
        'GET',
        undefined,
        signal,
      ),
  });
  const notices = useQuery({
    queryKey: ['gestion', 'avisos', false],
    queryFn: ({ signal }) => management<{ items: Aviso[] }>('/avisos', 'GET', undefined, signal),
  });
  const upcoming = useQuery({
    queryKey: ['gestion', 'programaciones', 'proxima', mode?.type],
    queryFn: ({ signal }) =>
      management<{
        jornada:
          | (Pick<Programa, 'id' | 'ruta' | 'sectores' | 'horaInicio' | 'horaFin'> & {
              fecha: string;
            })
          | null;
      }>(`/programaciones/proxima?servicio=${mode?.type}`, 'GET', undefined, signal),
    enabled: !!mode?.type && !id && !usesCloudflareSession,
  });
  const items = (programs.data?.items ?? []).filter((p) => !mode || modeFor(p) === mode);
  const route = items.find((p) => p.id === id);
  const view = params.get('vista') ?? (mode?.type ? 'participantes' : 'rutas');
  const user = session.data;
  if (!user) return null;
  const chooseView = (value: string) => setParams({ vista: value });
  return (
    <div className="pr-page">
      <div className="pr-container mvp-services">
        {mode && (
          <nav className="mvp-breadcrumb" aria-label="Ubicación actual">
            <Link to={base}>Servicios</Link>
            {id && <Link to={`${base}/${mode.slug}`}>{mode.label}</Link>}
          </nav>
        )}
        <header className="pr-page-head">
          <div>
            <p className="pr-eyebrow">{id ? mode?.label : showDay(today)}</p>
            <h1>{route ? `Ruta ${route.ruta}` : (mode?.label ?? 'Servicios')}</h1>
            <p>
              {route
                ? route.sectores.join(' · ') || route.rutaNombre
                : 'Programación y atención del servicio de recolección en Bagua.'}
            </p>
          </div>
          {user.rol !== 'consulta' && (
            <div className="mvp-actions">
              {mode && !id && !usesCloudflareSession && (
                <Button onClick={() => setCreating(true)}>Programar recolección</Button>
              )}
              <Button variant="outline" onClick={() => setNotice(true)}>
                <CalendarDays size={17} /> Suspensiones y avisos
              </Button>
            </div>
          )}
        </header>
        {!mode && (
          <div className="mvp-actions">
            <Button
              type="button"
              onClick={() => document.getElementById('bm-work-search')?.focus()}
            >
              Consultar un horario
            </Button>
            <span className="pr-muted">Busca una dirección o una ruta.</span>
          </div>
        )}
        {notices.data?.items
          .filter(
            (a) =>
              !a.retirado &&
              ((a.desde <= today && a.hasta >= today) ||
                (a.tipo === 'suspension' && a.hasta === previousDay(today))),
          )
          .map((a) => (
            <div className="mvp-service-notice" key={a.id}>
              <CalendarDays size={18} aria-hidden="true" />
              <div>
                <strong>{a.hasta < today ? 'Reanudación del servicio' : a.titulo}</strong>
                <p>
                  {a.hasta < today
                    ? `La suspensión «${a.titulo}» terminó el ${showDay(a.hasta)}.`
                    : a.mensaje}
                </p>
              </div>
            </div>
          ))}
        {programs.isError && (
          <p role="alert">
            No se pudo consultar la programación.{' '}
            <button className="pr-link-button" onClick={() => void programs.refetch()}>
              Reintentar
            </button>
          </p>
        )}
        {programs.isPending && <p role="status">Consultando programación…</p>}
        {!mode && (
          <>
            <section className="mvp-section" aria-labelledby="mvp-today">
              <h2 id="mvp-today">Recolección programada hoy</h2>
              <ScheduleTable rows={items.filter((p) => p.dias.includes(weekday(date)))} />
            </section>
            <section className="mvp-section" aria-labelledby="mvp-modes">
              <h2 id="mvp-modes">Modalidades de recolección</h2>
              <div className="mvp-mode-list">
                {modes.map(({ slug, label, Icon, type }) => (
                  <Link to={`${base}/${slug}`} key={slug}>
                    <Icon size={21} aria-hidden="true" />
                    <span>
                      <strong>{label}</strong>
                      <small>
                        {type
                          ? 'Participantes, programación y actividad'
                          : 'Rutas, calendario y área de atención'}
                      </small>
                    </span>
                    <ArrowRight size={17} aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </section>
          </>
        )}
        {mode && id && route && (
          <>
            <div className="mvp-route-summary">
              <div>
                <span>Turno de recolección</span>
                <strong>{time(route)}</strong>
              </div>
              <div>
                <span>Días de atención</span>
                <strong>{daysText(route.dias)}</strong>
              </div>
              <Link to={routeMap(route)}>
                <MapPin size={16} /> Área de atención
              </Link>
            </div>
            <p className="pr-muted">
              Turno programado de recolección. La hora de paso varía durante la jornada.
            </p>
            <Programacion user={user} ids={[route.id]} />
            <section className="mvp-section">
              <h2>Otros servicios en esta zona</h2>
              <ScheduleTable
                rows={(programs.data?.items ?? []).filter(
                  (p) => p.ruta === route.ruta && p.id !== route.id,
                )}
              />
            </section>
          </>
        )}
        {mode && id && programs.isSuccess && !route && (
          <p role="alert">No se encontró la ruta solicitada.</p>
        )}
        {mode && !id && (
          <>
            {mode.type && upcoming.data && (
              <div className="mvp-service-notice">
                <CalendarDays size={18} aria-hidden="true" />
                <div>
                  {upcoming.data.jornada ? (
                    <>
                      <strong>Próxima jornada · {showDay(upcoming.data.jornada.fecha)}</strong>
                      <p>
                        <Link
                          to={`${base}/${mode.slug}/${encodeURIComponent(upcoming.data.jornada.id)}`}
                        >
                          Ruta {upcoming.data.jornada.ruta}
                        </Link>{' '}
                        · {upcoming.data.jornada.horaInicio}–{upcoming.data.jornada.horaFin}
                        {upcoming.data.jornada.sectores.length
                          ? ` · ${upcoming.data.jornada.sectores.join(', ')}`
                          : ''}
                      </p>
                    </>
                  ) : (
                    <strong>Sin jornadas programadas en los próximos días</strong>
                  )}
                </div>
              </div>
            )}

            <div className="pr-segmented mvp-service-views" aria-label="Vistas del servicio">
              {(mode.type
                ? [
                    ['participantes', 'Participantes'],
                    ['programacion', 'Programación'],
                    ['actividad', 'Actividad'],
                  ]
                : [
                    ['rutas', 'Rutas'],
                    ['calendario', 'Calendario'],
                    ['territorio', 'Territorio'],
                  ]
              ).map(([key, name]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => chooseView(key!)}
                >
                  {name}
                </button>
              ))}
            </div>
            {view === 'calendario' && (
              <label className="mvp-date">
                Fecha de consulta
                <input
                  className="pr-field"
                  type="date"
                  value={date}
                  onChange={(e) =>
                    e.target.value && setParams({ vista: view, fecha: e.target.value })
                  }
                />
              </label>
            )}
            {view === 'territorio' ? (
              <ul className="mvp-route-list">
                {items.map((p) => (
                  <li key={p.id}>
                    <Link to={routeMap(p)}>
                      <MapPin size={17} /> Ruta {p.ruta} · {p.sectores.join(', ') || p.rutaNombre}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : mode.type && view === 'participantes' ? (
              <Participants kind={mode.type} office={user} />
            ) : mode.type && view === 'actividad' ? (
              usesCloudflareSession ? (
                <Link
                  className="mvp-action-link"
                  to={`/bagua-master/resultados?servicio=${mode.type}&detalle=visitas`}
                >
                  Consultar las visitas del programa <ArrowRight size={16} />
                </Link>
              ) : (
                <ResultadosParticipacion programContext={mode.type} />
              )
            ) : (
              <ScheduleTable
                rows={
                  view === 'calendario'
                    ? items.filter((p) => p.dias.includes(weekday(date)))
                    : items
                }
              />
            )}
          </>
        )}
        <Sheet
          open={notice}
          title="Suspensiones y avisos"
          description="Modificaciones temporales del servicio."
          onClose={() => setNotice(false)}
        >
          {notice && <Avisos user={user} />}
        </Sheet>
        {mode && (
          <Sheet
            open={creating}
            title="Programar recolección"
            description="Define un turno para una ruta documentada."
            onClose={() => setCreating(false)}
          >
            {creating && <CreateSchedule mode={mode} onClose={() => setCreating(false)} />}
          </Sheet>
        )}
      </div>
    </div>
  );
}

function CreateSchedule({ mode, onClose }: { mode: (typeof modes)[number]; onClose: () => void }) {
  const navigate = useNavigate();
  const data = useBaguaMasterRoutes(true);
  const client = useQueryClient();
  const [key] = useState(() => crypto.randomUUID());
  const save = useMutation({
    mutationFn: (input: unknown) => management<{ id: string }>('/programaciones', 'POST', input),
    onSuccess: async ({ id }) => {
      await client.invalidateQueries({ queryKey: ['gestion', 'programaciones'] });
      void client.invalidateQueries({ queryKey: ['bagua-master'] });
      onClose();
      navigate(`${base}/${mode.slug}/${id}`);
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      clave: key,
      ruta: form.get('ruta'),
      servicio: mode.type ?? 'convencional',
      dias: form.getAll('dia').map(Number),
      horaInicio: form.get('inicio'),
      horaFin: form.get('fin'),
      sectores: String(form.get('sectores') || '')
        .split(',')
        .map((sector) => sector.trim())
        .filter(Boolean),
      motivo: form.get('motivo'),
    });
  }
  return (
    <form className="gm-form" onSubmit={submit}>
      <label>
        Ruta documentada
        <select className="pr-field" name="ruta" required defaultValue="">
          <option value="" disabled>
            Elige una ruta
          </option>
          {data.data?.rutas.map((route) => (
            <option value={route.codigo} key={route.codigo}>
              {route.nombre}
            </option>
          ))}
        </select>
      </label>
      {data.isError && <p role="alert">No se pudieron cargar las rutas.</p>}
      <fieldset className="op-checks is-dias">
        <legend>Días de recolección</legend>
        {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((label, index) => (
          <label key={label}>
            <input type="checkbox" name="dia" value={index + 1} />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="op-form-grid">
        <label>
          Hora de inicio
          <input className="pr-field" type="time" name="inicio" required />
        </label>
        <label>
          Hora de fin
          <input className="pr-field" type="time" name="fin" required />
        </label>
      </div>
      <label>
        Sectores de atención
        <input
          className="pr-field"
          name="sectores"
          maxLength={300}
          placeholder="Separa los sectores con comas"
        />
      </label>
      <label>
        Motivo o referencia
        <input className="pr-field" name="motivo" required minLength={5} maxLength={300} />
      </label>
      {save.isError && (
        <p role="alert" className="pr-error">
          {save.error.message}
        </p>
      )}
      <Button type="submit" disabled={data.isPending || data.isError || save.isPending}>
        Guardar programación
      </Button>
    </form>
  );
}

function previousDay(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function ScheduleTable({ rows }: { rows: Programa[] }) {
  if (!rows.length) return <p className="mvp-empty">Sin jornadas programadas en esta consulta.</p>;
  return (
    <div className="mvp-table-scroll">
      <table className="mvp-table">
        <thead>
          <tr>
            <th>Ruta</th>
            <th>Modalidad y zona</th>
            <th>Días</th>
            <th>Turno</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const mode = modeFor(p);
            return (
              <tr key={p.id}>
                <th scope="row">
                  <Link to={routeLink(mode.slug, p)}>
                    <i style={{ background: p.color }} />
                    {p.ruta}
                  </Link>
                </th>
                <td>
                  {mode.label}
                  <small>{p.sectores.join(' · ')}</small>
                </td>
                <td>{daysText(p.dias)}</td>
                <td>
                  {p.suspendida ? <span className="pr-chip is-warn">Suspendida</span> : time(p)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Participants({ kind, office }: { kind: 'organicos' | 'reciclables'; office: User }) {
  const [search, setSearch] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [importing, setImporting] = useState(false);
  const query = useQuery({
    queryKey: ['gestion', 'participantes', kind, search.trim()],
    queryFn: ({ signal }) =>
      management<{
        items: {
          id: string;
          predioId: string;
          codigo: string;
          direccion: string;
          sector: string | null;
        }[];
      }>(
        `/participantes?servicio=${kind}&q=${encodeURIComponent(search.trim())}`,
        'GET',
        undefined,
        signal,
      ),
  });
  return (
    <section className="mvp-section">
      <div className="mvp-actions">
        <input
          className="pr-field"
          type="search"
          aria-label="Buscar participante"
          placeholder="Código, dirección o sector"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {office.rol !== 'consulta' && (
          <>
            <Button onClick={() => setEnrolling(true)}>
              <UserPlus size={17} /> Inscribir participante
            </Button>
            <Button variant="outline" onClick={() => setImporting(true)}>
              Importar padrón
            </Button>
          </>
        )}
      </div>
      {query.isPending && <p role="status">Buscando participantes…</p>}
      {query.isError && <p role="alert">No se pudieron consultar los participantes.</p>}
      {query.data?.items.length === 0 && (
        <p className="mvp-empty">Sin participantes en esta consulta.</p>
      )}
      {!!query.data?.items.length && (
        <table className="mvp-table">
          <thead>
            <tr>
              <th>Predio</th>
              <th>Código de padrón</th>
              <th>Sector</th>
            </tr>
          </thead>
          <tbody>
            {query.data.items.map((p) => (
              <tr key={p.id}>
                <td>
                  <Link to={`/bagua-master/padron/predio/${p.predioId}`}>{p.direccion}</Link>
                </td>
                <td>{p.codigo}</td>
                <td>{p.sector ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Empadronar open={enrolling} onClose={() => setEnrolling(false)} initialKind={kind} />
      <Sheet
        open={importing}
        title="Importar participantes"
        description="Revisar y confirmar la incorporación del padrón."
        onClose={() => setImporting(false)}
      >
        {importing && <ImportarPadron />}
      </Sheet>
    </section>
  );
}
