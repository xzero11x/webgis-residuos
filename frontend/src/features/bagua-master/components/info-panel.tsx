import { usesCloudflareSession } from '@/config/env';
import { useSession } from '@/features/product/use-session';
import './ficha-lugar.css';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { territoryHref } from '@/features/product/territory-links';
import { management } from '@/features/gestion/api';
import { ChevronDown, X } from 'lucide-react';
import { useBaguaMasterElement, useServiceAt } from '../hooks/use-bagua-master';
import { ServiceSchedule } from './service-schedule';
import { representativePoint } from './service-format';
import { CorrectionActions } from './map-corrections';
import type { Selection } from '../types';

const TABLE_NAMES: Record<string, string> = {
  red_vial: 'Vía',
  conector: 'Conector vial',
  edificio: 'Edificación',
  edificio_complemento: 'Edificación complementaria',
  parte_edificio: 'Parte de edificación',
  uso_suelo: 'Uso del suelo',
  agua: 'Agua',
  terreno: 'Terreno',
  lugar: 'Lugar',
  infraestructura: 'Infraestructura del servicio',
};

const INFRA_LABEL: Record<string, string> = {
  contenedor: 'Contenedor',
  punto_limpio: 'Punto limpio',
  centro_acopio: 'Centro de acopio',
  planta_organicos: 'Planta de compostaje',
  disposicion_final: 'Disposición final',
};
// Elementos puntuales o lineales: para ellos tiene sentido decir qué servicio pasa y a qué hora.
const SCHEDULE_TABLES = new Set([
  'edificio',
  'edificio_complemento',
  'lugar',
  'red_vial',
  'conector',
  'infraestructura',
]);

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function InfoPanel({
  selection,
  onClose,
  canEdit = false,
  onMove,
}: {
  selection: Selection;
  onClose: () => void;
  /** Sesión con permiso de escritura: muestra las acciones de corrección del mapa. */
  canEdit?: boolean;
  onMove?: (nombre: string) => void;
}) {
  const user = useSession().data;
  const [params] = useSearchParams();
  const linked = useQuery({
    queryKey: ['gestion', 'edificio-predios', selection.id],
    queryFn: () =>
      management<{
        items: { id: string; codigo: string; direccion: string; archivado: boolean }[];
      }>(`/espacial/edificios/${encodeURIComponent(selection.id)}/predios`),
    enabled: selection.tabla === 'edificio' && !usesCloudflareSession,
    retry: false,
    gcTime: 0,
  });
  const [collapsed, setCollapsed] = useState(false);
  const query = useBaguaMasterElement(usesCloudflareSession ? null : selection);
  const element = query.data;
  const schedulePoint = usesCloudflareSession
    ? (selection.point ?? null)
    : element && SCHEDULE_TABLES.has(selection.tabla)
      ? representativePoint(element.geometria)
      : null;
  const schedule = useServiceAt(schedulePoint);
  const kind = TABLE_NAMES[selection.tabla];
  // Una vía sin `names.primary` en Overture se dice tal cual: el dato falta en la fuente.
  const unnamedRoad = element?.tabla === 'red_vial' && !element.nombre;
  const recovered = element?.nombreComplementario ?? null;
  const title = element
    ? element.nombre ||
      recovered?.nombre ||
      (unnamedRoad
        ? 'Calle sin nombre'
        : element.tipo?.replace(/_/g, ' ') || kind || 'Elemento del mapa')
    : usesCloudflareSession
      ? selection.name || kind || 'Ubicación elegida'
      : 'Cargando…';
  return (
    <aside
      className={`bm-info ${collapsed ? 'is-collapsed' : ''}`}
      aria-label="Información del elemento"
      data-testid="bm-info"
    >
      <header className="bm-info-head">
        <button
          type="button"
          className="bm-info-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Mostrar información' : 'Plegar información'}
          onClick={() => setCollapsed(!collapsed)}
        >
          <ChevronDown size={16} />
        </button>
        <div className="bm-info-heading">
          <p className="bm-info-kind">{kind}</p>
          <h2 className="bm-info-title">{title}</h2>
        </div>
        <button
          type="button"
          className="bm-info-close"
          aria-label="Cerrar información"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      {!collapsed && (
        <div className="bm-info-body">
          {query.isError && <p role="alert">No se pudo cargar el elemento.</p>}
          {usesCloudflareSession && schedulePoint && (
            <section className="bm-recoleccion">
              <h3>Recolección en esta ubicación</h3>
              {schedule.isError ? (
                <p role="alert">No se pudo consultar el horario.</p>
              ) : (
                <ServiceSchedule services={schedule.data?.servicios} loading={schedule.isPending} />
              )}
            </section>
          )}
          {element && (
            <>
              {selection.tabla === 'edificio' && (
                <section>
                  <h3>Predio</h3>
                  {linked.isPending ? (
                    <p role="status">Consultando vínculos…</p>
                  ) : linked.isError ? (
                    <p>Se requiere sesión autorizada para consultar los vínculos.</p>
                  ) : linked.data.items.length ? (
                    <ul>
                      {linked.data.items.map((p) => (
                        <li key={p.id}>
                          <Link to={territoryHref({ predio: p.id, composicion: '' }, params)}>
                            {p.codigo} · {p.direccion}
                            {p.archivado ? ' · Archivado' : ''}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <>
                      <p>Sin predio registrado en esta edificación.</p>
                      {user && user.rol !== 'consulta' && (
                        <Link
                          className="pr-link"
                          to={territoryHref(
                            { edificio: selection.id, composicion: 'datos' },
                            params,
                          )}
                        >
                          Vincular o incorporar un predio
                        </Link>
                      )}
                    </>
                  )}
                </section>
              )}
              {schedulePoint && (
                <section className="bm-recoleccion" aria-labelledby="h-recoleccion">
                  <h3 id="h-recoleccion">Recolección aquí</h3>
                  <ServiceSchedule
                    services={schedule.data?.servicios}
                    loading={schedule.isPending}
                  />
                </section>
              )}
              {element.infraestructura && (
                <dl>
                  <Row label="Tipo">{INFRA_LABEL[element.tipo ?? ''] ?? element.tipo}</Row>
                  <Row label="Descripción">{element.infraestructura.descripcion}</Row>
                  {element.infraestructura.horario && (
                    <Row label="Horario">{element.infraestructura.horario}</Row>
                  )}
                  {element.infraestructura.materiales.length > 0 && (
                    <Row label="Recibe">{element.infraestructura.materiales.join(', ')}</Row>
                  )}
                </dl>
              )}
              {canEdit && (
                <CorrectionActions
                  selection={selection}
                  onMove={() => onMove?.(title)}
                  onHidden={onClose}
                />
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}
