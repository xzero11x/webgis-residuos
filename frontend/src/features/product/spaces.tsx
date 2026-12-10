import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, MapPin } from 'lucide-react';
import { env, usesCloudflareSession } from '@/config/env';
import { management, showDay } from '@/features/gestion/api';
import { Audit } from '@/features/gestion/audit';
import { Catalogs } from '@/features/gestion/catalogs';
import { PasswordChange, Users } from '@/features/gestion/users';
import { limaToday } from '@/features/operacion/tipos';
import { ResultadosOperacion } from './resultados-operacion';
import { SessionGate } from './session';
import '@/features/gestion/gestion.css';

const role = ['administrador'] as const;
const views = [
  { id: 'usuarios', label: 'Usuarios y roles', Component: Users },
  { id: 'catalogos', label: 'Catálogos', Component: Catalogs },
  { id: 'auditoria', label: 'Auditoría', Component: Audit },
];

export function AdministracionPage() {
  const [params, setParams] = useSearchParams();
  const visible = views.filter((view) => !usesCloudflareSession || view.id !== 'usuarios');
  const current = visible.find((view) => view.id === params.get('vista')) ?? visible[0]!;
  return (
    <SessionGate roles={[...role]}>
      {() => (
        <div className="pr-page">
          <div className="pr-container">
            <header className="pr-page-head">
              <div>
                <h1>Administración</h1>
                <p>Acceso del personal y cambios del sistema.</p>
              </div>
            </header>
            <div className="pr-segmented mvp-service-views" aria-label="Administración">
              {visible.map((view) => (
                <button
                  key={view.id}
                  type="button"
                  aria-pressed={current === view}
                  onClick={() => setParams({ vista: view.id })}
                >
                  {view.label}
                </button>
              ))}
            </div>
            <section className="pr-card pr-card-pad">
              <current.Component />
            </section>
          </div>
        </div>
      )}
    </SessionGate>
  );
}

export function CuentaPage() {
  return (
    <div className="pr-page">
      <div className="pr-container">
        <header className="pr-page-head">
          <h1>Mi cuenta</h1>
        </header>
        <section className="pr-card pr-card-pad">
          <PasswordChange />
        </section>
      </div>
    </div>
  );
}

interface Counts {
  inscritos: number;
  participaron: number;
  visitas: number;
  entrego: number;
  noEntrego: number;
  ausente: number;
  kg: number | null;
  sectores: string[];
}
interface Activity {
  id: string;
  predioId: string;
  codigo: string;
  codigoPadron: string | null;
  direccion: string;
  sector: string;
  fecha: string | null;
  resultado: 'entrego' | 'no_entrego' | 'ausente' | null;
}
const outcome = { entrego: 'Entregó', no_entrego: 'No entregó', ausente: 'Ausente' };
const detailLabels: Record<string, string> = {
  inscritos: 'Participantes inscritos al cierre',
  participaron: 'Inscritos con alguna entrega',
  visitas: 'Visitas registradas',
  entrego: 'Visitas con entrega',
  no_entrego: 'Visitas sin entrega',
  ausente: 'Visitas con ausencia',
  'sin-entrega': 'Inscritos sin entregas en el periodo',
};

export function ResultadosPage() {
  if (usesCloudflareSession)
    return (
      <SessionGate>
        {(user) => (
          <div className="pr-page">
            <div className="pr-container">
              <ResultadosOperacion user={user} />
            </div>
          </div>
        )}
      </SessionGate>
    );
  return <ResultadosParticipacion />;
}

export function ResultadosParticipacion({
  programContext,
}: { programContext?: 'organicos' | 'reciclables' } = {}) {
  const [params, setParams] = useSearchParams();
  const today = limaToday();
  const program =
    programContext ?? (params.get('servicio') === 'organicos' ? 'organicos' : 'reciclables');
  const from = params.get('desde') ?? `${today.slice(0, 7)}-01`;
  const until = params.get('hasta') ?? today;
  const sector = params.get('sector') ?? '';
  const detail = params.get('detalle') ?? (programContext ? 'visitas' : '');
  const current = detailLabels[detail];
  const page = Number(params.get('pagina')) || 1;
  const base = new URLSearchParams({
    servicio: program,
    desde: from,
    hasta: until,
    ...(sector ? { sector } : {}),
  });
  const reportUrl = '/resultados/participacion';
  const valid = Boolean(from && until && from <= until);
  const counts = useQuery({
    queryKey: ['gestion', 'participacion', base.toString()],
    queryFn: ({ signal }) => management<Counts>(`${reportUrl}?${base}`, 'GET', undefined, signal),
    enabled: valid,
  });
  const rows = useQuery({
    queryKey: ['gestion', 'participacion-detalle', base.toString(), detail, page],
    queryFn: ({ signal }) =>
      management<{ items: Activity[]; siguiente: boolean }>(
        `${reportUrl}?${new URLSearchParams({ ...Object.fromEntries(base), detalle: detail, page: String(page) })}`,
        'GET',
        undefined,
        signal,
      ),
    enabled: valid && Boolean(current),
  });
  function change(name: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete('pagina');
    if (name === 'servicio') next.delete('sector');
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next);
  }
  const data = counts.data;
  const metrics = [
    { key: 'inscritos', value: data?.inscritos },
    { key: 'participaron', value: data?.participaron },
    { key: 'visitas', value: data?.visitas },
    { key: 'entrego', value: data?.entrego },
  ];
  return (
    <div className={programContext ? 'mvp-program-activity' : 'pr-page'}>
      <div className={programContext ? undefined : 'pr-container'}>
        <header className="pr-page-head">
          <div>
            {programContext ? (
              <h2>Actividad del programa</h2>
            ) : (
              <>
                <h1>Resultados de participación</h1>
                <p>Visitas y entregas registradas en los programas selectivos.</p>
              </>
            )}
          </div>
        </header>
        <div className="mvp-actions mvp-result-filters">
          {!programContext && (
            <label>
              Programa
              <select
                className="pr-field"
                value={program}
                onChange={(e) => change('servicio', e.target.value)}
              >
                <option value="reciclables">Aprovechables</option>
                <option value="organicos">Orgánicos</option>
              </select>
            </label>
          )}
          <label>
            Desde
            <input
              className="pr-field"
              type="date"
              value={from}
              onChange={(e) => e.target.value && change('desde', e.target.value)}
            />
          </label>
          <label>
            Hasta
            <input
              className="pr-field"
              type="date"
              value={until}
              onChange={(e) => e.target.value && change('hasta', e.target.value)}
            />
          </label>
          <label>
            Sector
            <select
              className="pr-field"
              value={sector}
              onChange={(e) => change('sector', e.target.value)}
            >
              <option value="">Todos los sectores</option>
              {(data?.sectores ?? (sector ? [sector] : [])).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        </div>
        {!valid && <p role="alert">La fecha final debe ser igual o posterior al inicio.</p>}
        {valid && counts.isPending && <p role="status">Calculando resultados…</p>}
        {counts.isError && <p role="alert">No se pudieron consultar los resultados.</p>}
        {data && valid && (
          <>
            <div className="mvp-metrics">
              {metrics.map(({ key, value }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={detail === key}
                  onClick={() => change('detalle', key)}
                >
                  <span>{detailLabels[key]}</span>
                  <strong>{value?.toLocaleString('es-PE')}</strong>
                </button>
              ))}
            </div>
            <div className="mvp-actions mvp-outcomes">
              <button
                className="pr-link-button"
                aria-pressed={detail === 'no_entrego'}
                onClick={() => change('detalle', 'no_entrego')}
              >
                {data.noEntrego} sin entrega
              </button>
              <button
                className="pr-link-button"
                aria-pressed={detail === 'ausente'}
                onClick={() => change('detalle', 'ausente')}
              >
                {data.ausente} ausentes
              </button>
              <button
                className="pr-link-button"
                aria-pressed={detail === 'sin-entrega'}
                onClick={() => change('detalle', 'sin-entrega')}
              >
                Inscritos sin entregas
              </button>
              {data.kg !== null && <span>{data.kg.toLocaleString('es-PE')} kg pesados</span>}
              <a
                className="mvp-action-link"
                href={`${env.VITE_API_BASE_URL}/gestion${reportUrl}?${base}&detalle=${current ? detail : 'visitas'}&formato=csv`}
                download
              >
                <Download size={16} /> Exportar CSV
              </a>
            </div>
          </>
        )}
        {current && valid && (
          <section className="mvp-section">
            <h2>{current}</h2>
            {rows.isPending && <p role="status">Cargando registros…</p>}
            {rows.isError && <p role="alert">No se pudieron consultar los registros.</p>}
            {rows.data?.items.length === 0 && (
              <p className="mvp-empty">No hay registros para el filtro seleccionado.</p>
            )}
            {!!rows.data?.items.length && (
              <div className="mvp-table-scroll">
                <table className="mvp-table">
                  <thead>
                    <tr>
                      <th>Predio</th>
                      <th>Sector</th>
                      <th>Fecha</th>
                      <th>Resultado</th>
                      <th>Ubicación</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.data.items.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link to={`/bagua-master/padron/predio/${row.predioId}`}>
                            {row.direccion}
                          </Link>
                          <small>{row.codigoPadron ?? row.codigo}</small>
                        </td>
                        <td>{row.sector}</td>
                        <td>{row.fecha ? showDay(row.fecha) : '—'}</td>
                        <td>{row.resultado ? outcome[row.resultado] : '—'}</td>
                        <td>
                          <Link
                            to={`/bagua-master/mapa?predio=${row.predioId}`}
                            aria-label={`Localizar ${row.direccion}`}
                          >
                            <MapPin size={17} />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(page > 1 || rows.data?.siguiente) && (
              <div className="mvp-actions">
                <button
                  disabled={page === 1}
                  onClick={() =>
                    setParams({ ...Object.fromEntries(params), pagina: String(page - 1) })
                  }
                >
                  Anterior
                </button>
                <span>Página {page}</span>
                <button
                  disabled={!rows.data?.siguiente}
                  onClick={() =>
                    setParams({ ...Object.fromEntries(params), pagina: String(page + 1) })
                  }
                >
                  Siguiente
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
