import { Link } from 'react-router-dom';
import { useState } from 'react';
import { routeColor } from '../map/rutas-layers';
import { ArrowLeft, ChevronDown, X } from 'lucide-react';
import type { RouteSummary, RoutesResponse, ServiceProgram } from '../types';
import { useServicePrograms } from '../hooks/use-bagua-master';
import { SERVICE_COLOR, SERVICE_LABEL, formatDays } from './service-format';
import './service-schedule.css';

function Swatch({ route }: { route: RouteSummary }) {
  return (
    <svg className="bm-ruta-muestra" viewBox="0 0 28 8" aria-hidden="true">
      <line
        x1="2"
        y1="4"
        x2="26"
        y2="4"
        stroke={routeColor(route.codigo, route.color)}
        strokeWidth="4"
        strokeLinecap={route.estado === 'revision' ? 'butt' : 'round'}
        strokeDasharray={route.estado === 'revision' ? '5 3' : undefined}
      />
    </svg>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Ficha({ route, programs }: { route: RouteSummary; programs: ServiceProgram[] }) {
  return (
    <dl data-testid="bm-ruta-ficha">
      {programs.length > 0 && (
        <Row label="Servicio y horario">
          <ul className="bm-ruta-programas" data-testid="bm-ruta-programas">
            {programs.map((p) => (
              <li key={p.id}>
                <span
                  className="bm-horario-tipo"
                  style={{ background: SERVICE_COLOR[p.servicio] }}
                  aria-hidden="true"
                />
                <span>
                  <strong>{SERVICE_LABEL[p.servicio]}</strong> · {formatDays(p.dias)} ·{' '}
                  {p.horaInicio}–{p.horaFin}
                  <br />
                  <Link
                    className="pr-link"
                    to={`/bagua-master/servicios/${p.servicio === 'organicos' ? 'organicos' : p.servicio === 'reciclables' ? 'aprovechables' : 'no-aprovechables'}/${encodeURIComponent(p.id)}`}
                  >
                    Ver programación
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </Row>
      )}
      {programs.length === 0 && <Row label="Horario">Sin horario disponible.</Row>}
      {route.sectores.length > 0 && <Row label="Sectores">{route.sectores.join(', ')}</Row>}
    </dl>
  );
}

// Panel de rutas de recolección: lista con selector y ficha de la ruta destacada.
export function RoutesPanel({
  routes,
  loading,
  failed,
  selected,
  onSelect,
  onClose,
}: {
  routes: RoutesResponse | undefined;
  loading: boolean;
  failed: boolean;
  selected: string;
  onSelect: (code: string) => void;
  onClose: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const current = routes?.rutas.find((r) => r.codigo === selected);
  const programs = useServicePrograms().data?.programaciones ?? [];
  const programsOf = (code: string) => programs.filter((p) => p.ruta === code);
  return (
    <aside
      className={`bm-info bm-rutas ${collapsed ? 'is-collapsed' : ''}`}
      aria-label="Rutas de recolección"
      data-testid="bm-rutas-panel"
    >
      <header className="bm-info-head">
        <button
          type="button"
          className="bm-info-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Mostrar rutas' : 'Plegar rutas'}
          onClick={() => setCollapsed(!collapsed)}
        >
          <ChevronDown size={16} />
        </button>
        <div className="bm-info-heading">
          <p className="bm-info-kind">Rutas de recolección</p>
          <h2 className="bm-info-title">{current ? current.nombre : 'Elige una ruta'}</h2>
        </div>
        {current && (
          <button
            type="button"
            className="bm-info-close"
            aria-label="Volver a todas las rutas"
            title="Volver a todas las rutas"
            data-testid="bm-rutas-todas"
            onClick={() => onSelect('')}
          >
            <ArrowLeft size={17} />
          </button>
        )}
        <button
          type="button"
          className="bm-info-close"
          aria-label="Ocultar rutas"
          title="Ocultar rutas"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      {!collapsed && (
        <div className="bm-info-body">
          {failed && <p role="alert">No se pudieron cargar las rutas.</p>}
          {loading && !routes && <p>Cargando rutas…</p>}
          {routes && !current && (
            <>
              <ul className="bm-rutas-lista">
                {routes.rutas.map((route) => (
                  <li key={route.codigo}>
                    <button
                      type="button"
                      data-testid={`bm-ruta-${route.codigo}`}
                      aria-pressed={false}
                      onClick={() => onSelect(route.codigo)}
                    >
                      <Swatch route={route} />
                      <span className="bm-ruta-nombre">{route.nombre}</span>
                      {programsOf(route.codigo).length > 0 && (
                        <span className="bm-ruta-servicios">
                          {programsOf(route.codigo)
                            .map((p) => `${SERVICE_LABEL[p.servicio]} ${formatDays(p.dias)}`)
                            .join(' · ')}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {routes && current && <Ficha route={current} programs={programsOf(current.codigo)} />}
        </div>
      )}
    </aside>
  );
}
