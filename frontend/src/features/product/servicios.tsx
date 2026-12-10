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
import { RecordSheet } from './record-sheet';
import { recordSheetHref, territoryHref } from './territory-links';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import { VisitForm } from './visit-form';
import { VISIT_OUTCOME } from './visit-outcomes';
import '@/features/operacion/supervisor.css';

const base = '/bagua-master/servicios';
const modes = [
  { slug: 'no-aprovechables', label: 'Basura común', Icon: Truck, type: null },
  { slug: 'aprovechables', label: 'Reciclaje', Icon: Recycle, type: 'reciclables' },
  { slug: 'organicos', label: 'Orgánicos', Icon: Sprout, type: 'organicos' },
] as const;
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
const routeMap = (p: Programa) => territoryHref({ explorar: 'rutas', ruta: p.ruta });
const modeFor = (p: Programa) => modes.find((m) => m.type === p.servicio) ?? modes[0];
const time = (p: Programa) => `${p.horaInicio}–${p.horaFin}`;

export function ServiciosMvp() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState(false);
  const [creating, setCreating] = useState(false);
  const session = useSession();
  const [slug, legacyId] = pathname.slice(base.length + 1).split('/');
  const id = params.get('turno') ?? legacyId;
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
    enabled: !!mode?.type && !id,
  });
  const items = (programs.data?.items ?? []).filter((p) => !mode || modeFor(p) === mode);
  const route = (programs.data?.items ?? []).find((p) => p.id === id);
  const view = params.get('vista') ?? (mode?.type ? 'participantes' : 'rutas');
  const user = session.data;
  if (!user) return null;
  const canEditSchedule = user.rol !== 'consulta' && !usesCloudflareSession;
  const chooseView = (value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('vista', value);
      return next;
    });
  return (
    <div className="pr-page">
      <div className="pr-container mvp-services">
        {mode && (
          <nav className="mvp-breadcrumb" aria-label="Ubicación actual">
            <Link to={base}>Recolección</Link>
          </nav>
        )}
        <header className="pr-page-head">
          <div>
            {!mode && <p className="pr-eyebrow">{showDay(today)}</p>}
            <h1>{mode?.label ?? 'Recolección'}</h1>
          </div>
          {user.rol !== 'consulta' && (
            <div className="mvp-actions">
              {mode && !usesCloudflareSession && (
                <Button onClick={() => setCreating(true)}>Programar recolección</Button>
              )}
              <Button variant="outline" onClick={() => setNotice(true)}>
                <CalendarDays size={17} /> Suspensiones y avisos
              </Button>
            </div>
          )}
        </header>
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
              <ScheduleTable
                rows={items.filter((p) => p.dias.includes(weekday(date)))}
                editable={canEditSchedule}
              />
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
        {id && (
          <Sheet
            open
            wide
            title={route ? route.rutaNombre || `Ruta ${route.ruta}` : 'Programación'}
            description="Turnos de recolección para la ruta seleccionada."
            onClose={() => {
              const next = new URLSearchParams(params);
              next.delete('turno');
              next.delete('editar_turno');
              if (legacyId && mode) navigate(`${base}/${mode.slug}?${next}`, { replace: true });
              else setParams(next, { replace: true });
            }}
          >
            {route ? (
              <>
                <div className="mvp-actions">
                  <Button asChild variant="outline" size="sm">
                    <Link to={routeMap(route)}>
                      <MapPin size={16} /> Ver ruta en Territorio
                    </Link>
                  </Button>
                </div>
                <Programacion
                  key={`${route.id}-${params.get('editar_turno') ?? ''}`}
                  user={user}
                  ids={[route.id]}
                  date={date}
                  editId={params.get('editar_turno') === route.id ? route.id : null}
                />
                <section className="mvp-section">
                  <h2>Otros servicios en esta ruta</h2>
                  <ScheduleTable
                    sameRoute
                    editable={canEditSchedule}
                    rows={(programs.data?.items ?? []).filter(
                      (p) => p.ruta === route.ruta && p.id !== route.id,
                    )}
                  />
                </section>
              </>
            ) : programs.isPending ? (
              <p role="status">Consultando programación…</p>
            ) : (
              <p role="alert">No se encontró la ruta en la programación consultada.</p>
            )}
          </Sheet>
        )}
        {mode && (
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
                          to={`?${new URLSearchParams({ ...Object.fromEntries(params), turno: upcoming.data.jornada.id, fecha: upcoming.data.jornada.fecha })}`}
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
            {mode.type && view === 'participantes' ? (
              <Participants kind={mode.type} office={user} />
            ) : mode.type && view === 'actividad' ? (
              <ResultadosParticipacion programContext={mode.type} />
            ) : (
              <ScheduleTable
                editable={canEditSchedule}
                rows={
                  view === 'calendario'
                    ? items.filter((p) => p.dias.includes(weekday(date)))
                    : items
                }
              />
            )}
          </>
        )}
        {mode?.type && view !== 'actividad' && <RecordSheet program={mode.type} />}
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
      navigate(`${base}/${mode.slug}?vista=programacion&turno=${encodeURIComponent(id)}`);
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

function ScheduleTable({
  rows,
  sameRoute = false,
  editable = false,
}: {
  rows: Programa[];
  sameRoute?: boolean;
  editable?: boolean;
}) {
  const [params] = useSearchParams();
  if (!rows.length) return <p className="mvp-empty">Sin jornadas programadas en esta consulta.</p>;
  return (
    <div className="mvp-table-scroll">
      <table className="mvp-table">
        <thead>
          <tr>
            {!sameRoute && <th>Ruta</th>}
            <th>{sameRoute ? 'Servicio' : 'Modalidad y zona'}</th>
            <th>Días</th>
            <th>Turno</th>
            {editable && (
              <th>
                <span className="sr-only">Cambios</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const mode = modeFor(p);
            const routeParams = new URLSearchParams(params);
            routeParams.set('turno', p.id);
            routeParams.delete('editar_turno');
            const to = `?${routeParams}`;
            return (
              <tr key={p.id}>
                {!sameRoute && (
                  <th scope="row">
                    <Link to={to}>
                      <i style={{ background: p.color }} />
                      {p.rutaNombre || p.ruta}
                    </Link>
                  </th>
                )}
                <td>
                  {sameRoute ? <Link to={to}>{mode.label}</Link> : mode.label}
                  <small>{p.sectores.join(' · ')}</small>
                </td>
                <td>{daysText(p.dias)}</td>
                <td>
                  {p.suspendida ? <span className="pr-chip is-warn">Suspendida</span> : time(p)}
                </td>
                {editable && (
                  <td>
                    <Link
                      to={`?${new URLSearchParams({ ...Object.fromEntries(routeParams), editar_turno: p.id })}`}
                      aria-label={`Cambiar horario de ${p.rutaNombre || p.ruta}, ${mode.label}`}
                    >
                      Cambiar horario
                    </Link>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface ParticipantRow {
  id: string;
  predioId: string;
  codigo: string | null;
  direccion: string;
  sector: string | null;
  representante: string | null;
  desde: string;
  hasta: string | null;
  ultimaVisita: { fecha: string; resultado: keyof typeof VISIT_OUTCOME } | null;
}

function Participants({ kind, office }: { kind: 'organicos' | 'reciclables'; office: User }) {
  const [params] = useSearchParams();
  const edits = useWorkspaceEdits();
  const [search, setSearch] = useState('');
  const [enrolling, setEnrolling] = useState(false);
  const [importing, setImporting] = useState(false);
  const [visit, setVisit] = useState<ParticipantRow | null>(null);
  const [notice, setNotice] = useState('');
  const today = limaToday();
  const query = useQuery({
    queryKey: ['gestion', 'participantes', kind, search.trim()],
    queryFn: ({ signal }) =>
      management<{ items: ParticipantRow[] }>(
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
          placeholder={
            office.rol === 'consulta' ? 'Buscar dirección o sector' : 'Buscar nombre o dirección'
          }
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
      {notice && (
        <p className="pr-notice is-info" role="status">
          {notice}
        </p>
      )}
      {query.isPending && <p role="status">Buscando participantes…</p>}
      {query.isError && <p role="alert">No se pudieron consultar los participantes.</p>}
      {query.data?.items.length === 0 && (
        <p className="mvp-empty">Sin participantes en esta consulta.</p>
      )}
      {!!query.data?.items.length && (
        <ul className="mvp-participants" aria-label="Participantes del programa">
          {query.data.items.map((p) => (
            <li key={p.id} className="mvp-participant">
              <div>
                <Link
                  className="pr-link"
                  aria-label={p.representante ? `${p.representante}, ${p.direccion}` : undefined}
                  to={recordSheetHref(params, p.predioId)}
                >
                  {p.representante ?? p.direccion}
                </Link>
                {p.representante && <p>{p.direccion}</p>}
                <p className="pr-muted">
                  {p.ultimaVisita
                    ? `${VISIT_OUTCOME[p.ultimaVisita.resultado]} · ${showDay(p.ultimaVisita.fecha)}`
                    : 'Sin visitas registradas'}
                </p>
              </div>
              {office.rol !== 'consulta' && p.ultimaVisita?.fecha !== today && (
                <Button
                  variant="outline"
                  aria-label={`Registrar visita en ${p.direccion}`}
                  onClick={() => {
                    setNotice('');
                    setVisit(p);
                  }}
                >
                  Registrar visita
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Sheet
        open={Boolean(visit)}
        title="Registrar visita"
        description={visit?.direccion ?? 'Registra lo ocurrido en el predio.'}
        onClose={() => edits.run(() => setVisit(null))}
      >
        {visit && (
          <>
            <p className="mvp-visit-address">{visit.direccion}</p>
            <VisitForm
              participationId={visit.id}
              kind={kind}
              from={visit.desde}
              until={visit.hasta}
              onSaved={() => {
                setVisit(null);
                setNotice('Visita guardada.');
              }}
            />
          </>
        )}
      </Sheet>
      <Empadronar
        open={enrolling}
        onClose={() => setEnrolling(false)}
        initialKind={kind}
        fixedKind
      />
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
