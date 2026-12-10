import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Clock3,
  CloudOff,
  QrCode as QrIcon,
  ScanLine,
  Search,
  Truck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { management, showDay, type User } from '@/features/gestion/api';
import { usesCloudflareSession } from '@/config/env';
import { SessionGate } from './session';
import { ProponerRevision } from './revision-campo';
import { DeliveryForm } from './delivery-form';
import { QrScanner } from '@/features/qr/qr-scanner';
import { QrVisit } from '@/features/qr/qr-visit';
import { Empadronar } from '@/features/padron/empadronar';
import { enqueue, isOffline, useQueue } from '@/lib/cola-envios';
import { AVISO_TIPO, type Aviso } from '@/features/operacion/tipos';

// Recorrido de campo: lista del día por hora estimada de paso y registro de la visita en uno o dos
// toques (entregó con materiales y kilos, no entregó o ausente). Pensado para el celular.

type Kind = 'organicos' | 'reciclables';
type Result = 'entrego' | 'no_entrego' | 'ausente';
interface Program {
  id: string;
  ruta: string;
  rutaNombre: string;
  nombre: string;
  horaInicio: string;
  horaFin: string;
  operador: string;
}
interface Participant {
  participacionId: string;
  codigoPadron: string | null;
  codigoQr?: string | null;
  tipoGenerador: string | null;
  establecimiento: string | null;
  predioId: string;
  predioCodigo: string;
  direccion: string;
  sector: string | null;
  representante: string | null;
  horaEstimada: string | null;
  visitaId: string | null;
  resultado: Result | null;
  entregas: { material: string; cantidad: number | null }[];
  historial: Result[];
}
interface Route {
  fecha: string;
  programas: Program[];
  participantes: Participant[];
}

const RESULT_LABEL: Record<Result, string> = {
  entrego: 'Entregó',
  no_entrego: 'No entregó',
  ausente: 'Ausente',
};
const limaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());

export function CampoPage() {
  return (
    <SessionGate>
      {(user) => (usesCloudflareSession ? <CampoMuestra user={user} /> : <Campo user={user} />)}
    </SessionGate>
  );
}

type MuestraCampo = Omit<Route, 'participantes'> & {
  avisos?: Aviso[];
  participantes: Pick<
    Participant,
    | 'direccion'
    | 'historial'
    | 'horaEstimada'
    | 'participacionId'
    | 'predioCodigo'
    | 'predioId'
    | 'resultado'
    | 'sector'
  >[];
};

function CampoMuestra({ user }: { user: User }) {
  const [kind, setKind] = useState<Kind>('reciclables');
  const [showRegister, setShowRegister] = useState(false);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const writable = user.rol !== 'consulta';
  const qrCode = params.get('qr');
  const via = params.get('via') === 'codigo' ? 'codigo' : 'qr';
  const query = useQuery({
    queryKey: ['gestion', 'campo-muestra', kind, showRegister],
    queryFn: ({ signal }) =>
      management<MuestraCampo>(
        `/campo?servicio=${kind}${showRegister ? '&vista=padron' : ''}`,
        'GET',
        undefined,
        signal,
      ),
  });
  const people = query.data?.participantes ?? [];
  const save = useMutation({
    mutationFn: (body: {
      participacionId: string;
      resultado: Result;
      entregas: Participant['entregas'];
      clave: string;
    }) => management('/visitas', 'POST', { ...body, fecha: query.data?.fecha }),
    onSuccess: async () => {
      setOpen(null);
      await client.invalidateQueries({ queryKey: ['gestion'] });
    },
  });
  const submit = (
    participacionId: string,
    resultado: Result,
    entregas: Participant['entregas'] = [],
  ) => save.mutate({ participacionId, resultado, entregas, clave: crypto.randomUUID() });
  const term = filter.trim().toLowerCase();
  const visible = people.filter((p) =>
    [p.direccion, p.predioCodigo, p.sector].some((v) => v?.toLowerCase().includes(term)),
  );
  return (
    <div className="pr-page pr-embed cp-page">
      <div className="pr-container cp-container">
        <header className="cp-head">
          <h1>Recorrido de campo</h1>
          <p>
            {writable
              ? 'Registra visitas en el recorrido simulado.'
              : 'Consulta el último recorrido simulado de cada servicio.'}
          </p>
          <div className="pr-segmented" role="group" aria-label="Servicio">
            {(['organicos', 'reciclables'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                {k === 'organicos' ? 'Orgánicos' : 'Reciclables'}
              </button>
            ))}
          </div>
          <div className="pr-segmented" role="group" aria-label="Vista de Campo">
            <button
              type="button"
              aria-pressed={!showRegister}
              onClick={() => {
                setShowRegister(false);
                setOpen(null);
              }}
            >
              Último recorrido
            </button>
            <button
              type="button"
              aria-pressed={showRegister}
              onClick={() => {
                setShowRegister(true);
                setOpen(null);
              }}
            >
              Padrón activo
            </button>
          </div>
          <div className="cp-qr">
            {writable && (
              <button
                type="button"
                className="cp-escanear"
                onClick={() => setScanning(true)}
                data-testid="cp-escanear"
              >
                <ScanLine size={18} aria-hidden="true" /> Escanear sticker QR
              </button>
            )}
            <Link to="/bagua-master/campo/etiquetas" className="cp-stickers">
              <QrIcon size={15} aria-hidden="true" /> Stickers
            </Link>
            {writable && (
              <>
                <Link to="/bagua-master/campo/ruta" className="cp-stickers">
                  <Truck size={15} aria-hidden="true" /> Ruta del vehículo
                </Link>
                <button type="button" className="cp-stickers" onClick={() => setEnrolling(true)}>
                  <UserPlus size={15} aria-hidden="true" /> Inscribir participante
                </button>
              </>
            )}
          </div>
          {query.data && (
            <p>
              {showDay(query.data.fecha)} · {people.length}{' '}
              {showRegister ? 'inscripciones vigentes' : 'predios en el recorrido'}
            </p>
          )}
          {query.data?.programas.map((p) => (
            <p key={p.id} className="cp-programa">
              <Clock3 size={14} aria-hidden="true" /> {p.nombre} · {p.horaInicio}–{p.horaFin}
            </p>
          ))}
          {query.data?.avisos?.map((notice) => (
            <p key={notice.id} className="pr-notice">
              <strong>
                {AVISO_TIPO[notice.tipo]} · {notice.titulo}
              </strong>{' '}
              {notice.mensaje}
            </p>
          ))}
        </header>
        {writable && (
          <Empadronar open={enrolling} onClose={() => setEnrolling(false)} initialKind={kind} />
        )}
        {writable && scanning && (
          <QrScanner
            onClose={() => setScanning(false)}
            onCode={(code, source) => {
              setScanning(false);
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set('qr', code);
                next.set('via', source);
                return next;
              });
            }}
          />
        )}
        {writable && qrCode && (
          <QrVisit
            code={qrCode}
            date={query.data?.fecha ?? limaToday()}
            via={via}
            onClose={() =>
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.delete('qr');
                next.delete('via');
                return next;
              })
            }
            onSaved={() => void client.invalidateQueries({ queryKey: ['gestion'] })}
          />
        )}
        {query.isPending && <p role="status">Cargando el recorrido…</p>}
        {query.isError && <p role="alert">No se pudo cargar el recorrido.</p>}
        {save.isError && (
          <p role="alert" className="cp-error">
            {save.error.message}
          </p>
        )}
        {save.isSuccess && <p role="status">Visita guardada.</p>}
        {query.data && (
          <>
            <label className="cp-buscar">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label="Buscar en el recorrido"
                placeholder="Dirección, código o sector"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            {!visible.length && <p>Sin predios para esta consulta.</p>}
            <ul className="cp-lista" data-testid="cp-lista">
              {visible.map((p) => (
                <li key={p.participacionId} className={p.resultado ? `is-${p.resultado}` : ''}>
                  <div className="cp-fila">
                    <span className="cp-hora">{p.horaEstimada ?? '—'}</span>
                    <div className="cp-datos">
                      <strong>
                        <Link to={`/bagua-master/padron/predio/${p.predioId}`}>{p.direccion}</Link>
                      </strong>
                      <span>
                        {p.predioCodigo} {p.sector ? `· ${p.sector}` : ''}
                      </span>
                      <span className="cp-historial" aria-label="Últimas visitas">
                        {[...p.historial].reverse().map((r, i) => (
                          <i key={i} className={`pr-visita is-${r}`} title={RESULT_LABEL[r]} />
                        ))}
                      </span>
                    </div>
                    <span className="pr-chip">
                      {p.resultado ? RESULT_LABEL[p.resultado] : 'Pendiente'}
                    </span>
                  </div>
                  {writable &&
                    !p.resultado &&
                    (open === p.participacionId ? (
                      <DeliveryForm
                        kind={kind}
                        saving={save.isPending}
                        onCancel={() => setOpen(null)}
                        onSave={(entregas) => submit(p.participacionId, 'entrego', entregas)}
                      />
                    ) : (
                      <div className="cp-acciones">
                        <button
                          type="button"
                          className="is-ok"
                          disabled={save.isPending}
                          onClick={() => setOpen(p.participacionId)}
                        >
                          Entregó
                        </button>
                        <button
                          type="button"
                          disabled={save.isPending}
                          onClick={() => submit(p.participacionId, 'no_entrego')}
                        >
                          No entregó
                        </button>
                        <button
                          type="button"
                          disabled={save.isPending}
                          onClick={() => submit(p.participacionId, 'ausente')}
                        >
                          Ausente
                        </button>
                      </div>
                    ))}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function Campo({ user }: { user: User }) {
  const [kind, setKind] = useState<Kind>(user.campo_servicio ?? 'reciclables');
  const [date, setDate] = useState(limaToday());
  const [filter, setFilter] = useState('');
  const [review, setReview] = useState<Participant | null>(null);
  const [view, setView] = useState('jornada');
  const [lookup, setLookup] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [scanning, setScanning] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const client = useQueryClient();
  const send = useCallback(
    async (path: string, body: unknown) => {
      await management(path, 'POST', body);
      void client.invalidateQueries({ queryKey: ['gestion'] });
    },
    [client],
  );
  const queue = useQueue(send, user.id);
  const group = `campo:${kind}:${date}`;
  // Visitas registradas sin señal: se ven como hechas y se envían solas al volver la conexión.
  const pendingVisits = useMemo(
    () =>
      new Map(
        queue.pendientes
          .filter((item) => item.grupo === group)
          .map((item) => {
            const body = item.body as { participacionId: string; resultado: Result };
            return [body.participacionId, body.resultado] as const;
          }),
      ),
    [queue.pendientes, group],
  );
  const qrCode = params.get('qr');
  const qrVia = params.get('via') === 'codigo' ? 'codigo' : 'qr';
  const readOnly = user.rol === 'consulta';
  const cacheKey = `bagua-jornada-${user.id}-${kind}-${date}`;
  const query = useQuery({
    queryKey: ['gestion', 'campo', kind, date, user.id],
    queryFn: async ({ signal }) => {
      const data = await management<Route>(
        `/campo?${new URLSearchParams({ servicio: kind, fecha: date })}`,
        'GET',
        undefined,
        signal,
      );
      try {
        sessionStorage.setItem(
          cacheKey,
          JSON.stringify({
            ...data,
            participantes: data.participantes.map((p) => ({
              ...p,
              representante: null,
              establecimiento: null,
            })),
          }),
        );
      } catch {
        /* sin almacenamiento: el recorrido no queda guardado para usarlo sin señal */
      }
      return data;
    },
    initialData: () => {
      try {
        const raw = sessionStorage.getItem(cacheKey);
        return raw ? (JSON.parse(raw) as Route) : undefined;
      } catch {
        return undefined;
      }
    },
    enabled: !readOnly,
    retry: false,
  });
  const missed = useQuery({
    queryKey: ['gestion', 'campo-busqueda', user.id, kind, date, lookup],
    queryFn: ({ signal }) =>
      management<Route>(
        `/campo?${new URLSearchParams({ servicio: kind, fecha: date, q: lookup })}`,
        'GET',
        undefined,
        signal,
      ),
    enabled: view === 'buscar' && lookup.length >= 4,
    retry: false,
  });
  const save = useMutation({
    networkMode: 'always',
    mutationFn: async (body: {
      participacionId: string;
      resultado: Result;
      entregas: { material: string; cantidad: number | null }[];
    }) => {
      const full = {
        clave: crypto.randomUUID(),
        fecha: date,
        observaciones: '',
        origen: 'lista',
        ...body,
      };
      try {
        return await management('/visitas', 'POST', full);
      } catch (error) {
        if (!isOffline(error)) throw error;
        const who = query.data?.participantes.find(
          (p) => p.participacionId === body.participacionId,
        );
        enqueue({
          id: full.clave,
          owner: user.id,
          grupo: group,
          path: '/visitas',
          label: `Visita ${who?.codigoPadron ?? ''} · ${RESULT_LABEL[body.resultado]}`,
          body: full,
        });
        return null;
      }
    },
    onSuccess: () => {
      setOpen(null);
      void client.invalidateQueries({ queryKey: ['gestion', 'campo', kind, date, user.id] });
      void client.invalidateQueries({ queryKey: ['gestion'] });
    },
  });
  const undo = useMutation({
    mutationFn: (visitId: string) =>
      management(`/visitas/${visitId}/anular`, 'POST', {
        motivo: 'Corregido en campo: registrado por error',
      }),
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: ['gestion', 'campo', kind, date, user.id] }),
  });

  const people = useMemo(() => {
    const jornada = query.data?.participantes ?? [];
    if (view !== 'buscar') return jornada;
    return [
      ...new Map(
        [...jornada, ...(missed.data?.participantes ?? [])].map((p) => [p.participacionId, p]),
      ).values(),
    ];
  }, [query.data, missed.data, view]);
  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return term
      ? people.filter((p) =>
          [p.direccion, p.codigoPadron, p.representante, p.establecimiento, p.sector]
            .filter(Boolean)
            .some((v) => v!.toLowerCase().includes(term)),
        )
      : people;
  }, [people, filter]);
  const listed =
    view === 'registros'
      ? visible.filter((p) => p.resultado || pendingVisits.has(p.participacionId))
      : visible;
  const qrCached = people.find((p) => p.codigoQr === qrCode);
  const done = people.filter((p) => p.resultado || pendingVisits.has(p.participacionId)).length;
  const delivered = people.filter(
    (p) => (p.resultado ?? pendingVisits.get(p.participacionId)) === 'entrego',
  ).length;

  if (readOnly)
    return (
      <div className="pr-page">
        <div className="pr-container">
          <div className="pr-card pr-empty">
            <strong>Recorrido de campo</strong>
            Tu perfil es de consulta: el registro de visitas corresponde a promotores y
            recicladores.
          </div>
        </div>
      </div>
    );

  return (
    <div className="pr-page pr-embed cp-page">
      <div className="pr-container cp-container">
        <header className="cp-head">
          <p className="pr-eyebrow">{showDay(date)}</p>
          <h1>Mi jornada</h1>
          <div className="cp-controls">
            <div className="pr-segmented" role="group" aria-label="Servicio">
              {(['organicos', 'reciclables'] as Kind[]).map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {k === 'organicos' ? 'Orgánicos' : 'Aprovechables'}
                </button>
              ))}
            </div>
            <input
              type="date"
              aria-label="Fecha del recorrido"
              value={date}
              max={limaToday()}
              onChange={(event) => event.target.value && setDate(event.target.value)}
            />
          </div>
          <div className="cp-qr">
            <button
              type="button"
              className="cp-escanear"
              onClick={() => setScanning(true)}
              data-testid="cp-escanear"
            >
              <ScanLine size={18} aria-hidden="true" /> Escanear QR
            </button>
            {user.rol === 'administrador' && (
              <Link to="/bagua-master/campo/etiquetas" className="cp-stickers">
                <QrIcon size={15} aria-hidden="true" /> Etiquetas QR
              </Link>
            )}
            <button
              type="button"
              className="cp-stickers"
              onClick={() => setEnrolling(true)}
              data-testid="cp-inscribir"
            >
              <UserPlus size={15} aria-hidden="true" /> Inscribir participante
            </button>
          </div>
          <nav className="pr-segmented mvp-service-views" aria-label="Jornada de campo">
            {['jornada', 'buscar', 'registros'].map((item) => (
              <button
                type="button"
                key={item}
                aria-pressed={view === item}
                onClick={() => {
                  setView(item);
                  setFilter('');
                  setLookup('');
                }}
              >
                {item === 'jornada' ? 'Jornada' : item === 'buscar' ? 'Buscar' : 'Registros'}
              </button>
            ))}
          </nav>
          {queue.rechazados.length > 0 && (
            <div role="alert" className="cp-error">
              <strong>Registros que requieren revisión</strong>
              <ul>
                {queue.rechazados.map((item) => (
                  <li key={item.id}>
                    {item.label} · {item.error}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {queue.pendientes.length > 0 && (
            <p className="cp-programa" role="status" data-testid="cp-cola">
              <CloudOff size={14} aria-hidden="true" /> {queue.pendientes.length} registro(s) sin
              señal: se enviarán solos al volver la conexión.
            </p>
          )}
          {query.data?.programas.map((p) => (
            <p key={p.id} className="cp-programa">
              <Clock3 size={14} aria-hidden="true" /> {p.nombre} · {p.rutaNombre.split(' · ')[0]} ·{' '}
              {p.horaInicio}–{p.horaFin}
            </p>
          ))}
        </header>
        {scanning && (
          <QrScanner
            onClose={() => setScanning(false)}
            onCode={(code, via) => {
              setScanning(false);
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set('qr', code);
                next.set('via', via);
                return next;
              });
            }}
          />
        )}
        <Empadronar open={enrolling} onClose={() => setEnrolling(false)} initialKind={kind} />
        {qrCode && (
          <QrVisit
            code={qrCode}
            date={date}
            via={qrVia}
            owner={user.id}
            cached={
              qrCached
                ? {
                    codigo: qrCode,
                    fecha: date,
                    predio: {
                      id: qrCached.predioId,
                      codigo: qrCached.predioCodigo,
                      direccion: qrCached.direccion,
                      sector: qrCached.sector,
                    },
                    participaciones: [
                      {
                        ...qrCached,
                        servicio: kind === 'organicos' ? 'Orgánicos' : 'Aprovechables',
                        tipo: kind,
                        programadoHoy: true,
                      },
                    ],
                  }
                : undefined
            }
            onClose={() =>
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.delete('qr');
                next.delete('via');
                return next;
              })
            }
            onSaved={() => void client.invalidateQueries({ queryKey: ['gestion'] })}
          />
        )}

        <ProponerRevision participant={review} onClose={() => setReview(null)} />
        {query.isPending && <p role="status">Cargando el recorrido…</p>}
        {query.isError && !query.data && (
          <p role="alert">No se pudo descargar la jornada. Revisa la conexión.</p>
        )}
        {query.data && view === 'jornada' && query.data.programas.length === 0 && (
          <div className="pr-card pr-empty" data-testid="cp-sin-programa">
            <strong>Sin jornada programada para esta fecha</strong>
            Puedes buscar un participante o identificar su predio con el QR.
            <button className="pr-link-button" onClick={() => setView('buscar')}>
              Buscar participante
            </button>
          </div>
        )}
        {(query.data || view === 'buscar') && (
          <>
            {people.length > 0 && (
              <div className="cp-progreso" role="status">
                <div className="cp-barra">
                  <span style={{ width: `${people.length ? (100 * done) / people.length : 0}%` }} />
                </div>
                <span>
                  <strong>{done}</strong> de {people.length} visitados ·{' '}
                  <strong>{delivered}</strong> entregaron
                </span>
              </div>
            )}
            {view === 'buscar' && (
              <form
                className="cp-buscar"
                onSubmit={(e) => {
                  e.preventDefault();
                  setLookup(filter.trim());
                }}
              >
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Buscar dirección o código"
                  placeholder="Dirección o código"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
                <button type="submit" disabled={filter.trim().length < 4}>
                  Buscar
                </button>
              </form>
            )}
            {view === 'buscar' && missed.isFetching && <p role="status">Buscando participante…</p>}
            {view === 'buscar' && lookup && !listed.length && missed.isError && (
              <p role="alert">
                No se pudo buscar.{' '}
                <button
                  type="button"
                  className="pr-link-button"
                  onClick={() => void missed.refetch()}
                >
                  Reintentar
                </button>
              </p>
            )}
            {view === 'buscar' &&
              lookup &&
              !listed.length &&
              missed.isSuccess &&
              !missed.isFetching && (
                <p role="status" className="mvp-empty">
                  No encontramos participantes. Prueba con el código o una dirección distinta.
                </p>
              )}
            {view === 'registros' && !listed.length && (
              <p className="mvp-empty">Todavía no hay visitas registradas en esta vista.</p>
            )}
            {undo.isError && (
              <p className="cp-error" role="alert">
                {undo.error.message}
              </p>
            )}
            {save.isError && (
              <p role="alert" className="cp-error">
                {save.error instanceof Error ? save.error.message : 'No se pudo guardar.'}
              </p>
            )}
            <ul className="cp-lista" data-testid="cp-lista">
              {listed.map((p) => (
                <li key={p.participacionId} className={p.resultado ? `is-${p.resultado}` : ''}>
                  <div className="cp-fila">
                    <div className="cp-datos">
                      <strong>{p.direccion}</strong>
                      <span>
                        {p.codigoPadron} ·{' '}
                        {p.establecimiento ?? p.representante ?? 'Sin representante'}
                        {p.sector ? ` · ${p.sector}` : ''}
                      </span>
                      <span className="cp-historial" aria-label="Últimas visitas">
                        {[...p.historial].reverse().map((r, i) => (
                          <i key={i} className={`pr-visita is-${r}`} title={RESULT_LABEL[r]} />
                        ))}
                        <button
                          className="pr-link-button"
                          type="button"
                          onClick={() => setReview(p)}
                        >
                          Solicitar revisión
                        </button>
                        {user.rol !== 'operario' && (
                          <Link to={`/bagua-master/padron/predio/${p.predioId}`}>Expediente</Link>
                        )}
                      </span>
                    </div>
                  </div>
                  {!p.resultado && pendingVisits.has(p.participacionId) ? (
                    <div className="cp-hecho">
                      <span className="pr-chip is-warn">
                        {RESULT_LABEL[pendingVisits.get(p.participacionId)!]} · por enviar
                      </span>
                    </div>
                  ) : p.resultado ? (
                    <div className="cp-hecho">
                      <span className={`pr-chip ${p.resultado === 'entrego' ? 'is-violet' : ''}`}>
                        {RESULT_LABEL[p.resultado]}
                        {p.entregas.length
                          ? ` · ${p.entregas
                              .map((e) =>
                                e.cantidad ? `${e.material} ${e.cantidad} kg` : e.material,
                              )
                              .join(', ')}`
                          : ''}
                      </span>
                      <button
                        type="button"
                        className="cp-deshacer"
                        disabled={undo.isPending}
                        onClick={() => p.visitaId && undo.mutate(p.visitaId)}
                      >
                        Corregir
                      </button>
                    </div>
                  ) : open === p.participacionId ? (
                    <DeliveryForm
                      kind={kind}
                      weigh={false}
                      saving={save.isPending}
                      onCancel={() => setOpen(null)}
                      onSave={(entregas) =>
                        save.mutate({
                          participacionId: p.participacionId,
                          resultado: 'entrego',
                          entregas,
                        })
                      }
                    />
                  ) : (
                    <div className="cp-acciones">
                      <button
                        type="button"
                        className="is-ok"
                        onClick={() => setOpen(p.participacionId)}
                      >
                        <Check size={16} aria-hidden="true" /> Entregó
                      </button>
                      <button
                        type="button"
                        disabled={save.isPending}
                        onClick={() =>
                          save.mutate({
                            participacionId: p.participacionId,
                            resultado: 'no_entrego',
                            entregas: [],
                          })
                        }
                      >
                        <X size={16} aria-hidden="true" /> No entregó
                      </button>
                      <button
                        type="button"
                        disabled={save.isPending}
                        onClick={() =>
                          save.mutate({
                            participacionId: p.participacionId,
                            resultado: 'ausente',
                            entregas: [],
                          })
                        }
                      >
                        <UserX size={16} aria-hidden="true" /> Ausente
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
