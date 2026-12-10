import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Map as MapIcon, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usesCloudflareSession } from '@/config/env';
import { UnitReference } from '@/features/bagua-master/components/unit-reference';
import { useBaguaMasterRoutes } from '@/features/bagua-master/hooks/use-bagua-master';
import { Programacion } from '@/features/operacion/programacion';
import { useSession } from './use-session';
import { Records } from './expedientes';
import { PredioRecord } from './expediente-predio';
import { PersonRecord } from './expediente-persona';
import { legacyWorkTarget } from './legacy';
import { territoryHref } from './territory-links';
import { useMediaQuery } from './workspace/workspace-hooks';
import './territory.css';

const MapWorkspace = lazy(() =>
  import('@/features/bagua-master/bagua-master-page').then(({ BaguaMasterPage }) => ({
    default: BaguaMasterPage,
  })),
);
function useRegionScroll(key: string) {
  const region = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const remember = () => {
    if (key && region.current?.clientHeight) positions.current.set(key, region.current.scrollTop);
  };
  useLayoutEffect(() => {
    const node = region.current;
    if (node) node.scrollTop = positions.current.get(key) ?? 0;
  }, [key]);
  return [region, remember] as const;
}

export function Territory() {
  const { data: user } = useSession();
  const [params, setParams] = useSearchParams();
  const desktop = useMediaQuery('(min-width: 960px)');
  const legacy = legacyWorkTarget(params);
  const requested = params.get('composicion');
  const predio = params.get('predio');
  const person = user?.rol !== 'consulta' ? params.get('persona') : null;
  const route = params.get('ruta');
  const routeData = useBaguaMasterRoutes(Boolean(route));
  const routeSummary = routeData.data?.rutas.find((item) => item.codigo === route);
  const unit = predio && params.get('unidad');
  const hasRecord = Boolean(predio || person || route);
  const mapTask = params.get('espacial') === 'revision' || params.has('lugar');
  const composition = mapTask
    ? 'mapa'
    : requested === 'datos' || requested === 'mapa'
      ? requested
      : desktop && (hasRecord || requested === 'ambos')
        ? 'ambos'
        : 'datos';
  const showData = composition !== 'mapa';
  const showMap = composition !== 'datos';
  const reviewPredio = user && user.rol !== 'consulta' && !usesCloudflareSession ? predio : null;
  const selection = unit || predio || person || route || '';
  const [workspace, rememberScroll] = useRegionScroll(showData ? selection || 'padron' : '');
  // El mapa y el padrón conservan sus nodos al cambiar de composición.
  // La carga del mapa empieza en la primera composición que lo necesita.
  const [mapOpened, setMapOpened] = useState(showMap);
  if (showMap && !mapOpened) setMapOpened(true);

  if (legacy) return <Navigate to={legacy} replace />;
  if (!user) return null;
  function setComposition(value: string) {
    rememberScroll();
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === 'datos' && !hasRecord) next.delete('composicion');
        else next.set('composicion', value);
        if (value !== 'mapa') {
          for (const key of ['espacial', 'edificio_revision', 'lugar', 'x', 'y']) next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  }
  return (
    <section className="tr-workspace" aria-labelledby="tr-title">
      <header className="tr-toolbar">
        <h1 id="tr-title" className={composition === 'mapa' || hasRecord ? 'sr-only' : undefined}>
          Predios y personas
        </h1>
        {composition === 'mapa' ? (
          <Button
            variant="ghost"
            onClick={() => setComposition(desktop && hasRecord ? 'ambos' : 'datos')}
            aria-controls="tr-data"
          >
            <ArrowLeft /> {hasRecord ? 'Volver a la ficha' : 'Volver a predios'}
          </Button>
        ) : (
          hasRecord && (
            <Button asChild variant="ghost">
              <Link to={territoryHref({ composicion: '' }, params)}>
                <ArrowLeft /> Volver a predios
              </Link>
            </Button>
          )
        )}
        {composition === 'datos' && (
          <Button
            variant="outline"
            onClick={() => setComposition(desktop && hasRecord ? 'ambos' : 'mapa')}
            aria-controls="tr-map"
          >
            <MapIcon /> Ver mapa
          </Button>
        )}
        {composition === 'ambos' && (
          <div className="tr-map-actions">
            {reviewPredio && (
              <Button asChild size="sm" variant="ghost">
                <Link
                  to={territoryHref(
                    { predio: reviewPredio, espacial: 'revision', composicion: 'mapa' },
                    params,
                  )}
                >
                  Revisar ubicación
                </Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setComposition('mapa')}>
              <Maximize2 /> Ampliar mapa
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setComposition('datos')}
              aria-controls="tr-map"
            >
              Ocultar mapa
            </Button>
          </div>
        )}
        {composition === 'mapa' && reviewPredio && !mapTask && (
          <Button asChild size="sm" variant="ghost">
            <Link
              to={territoryHref(
                { predio: reviewPredio, espacial: 'revision', composicion: 'mapa' },
                params,
              )}
            >
              Revisar ubicación
            </Link>
          </Button>
        )}
      </header>
      <div
        className="tr-regions"
        ref={workspace}
        onScroll={rememberScroll}
        data-composition={composition}
      >
        <section
          id="tr-data"
          className="tr-data"
          aria-label="Datos territoriales"
          hidden={!showData}
          inert={!showData}
        >
          <div className="tr-records" hidden={hasRecord} inert={hasRecord}>
            <Records user={user} />
          </div>
          {hasRecord && (
            <div className="tr-selection">
              {unit && (
                <div className="tr-selection-bar">
                  <Button asChild variant="ghost" size="sm">
                    <Link to={territoryHref({ predio: predio! }, params)}>
                      Volver a la ficha del predio
                    </Link>
                  </Button>
                </div>
              )}
              <div className="tr-detail" key={selection}>
                {predio ? (
                  unit ? (
                    <UnitReference predio={predio} id={unit} />
                  ) : (
                    <PredioRecord id={predio} user={user} />
                  )
                ) : person ? (
                  <PersonRecord id={person} />
                ) : (
                  route && (
                    <div className="pr-container tr-route">
                      <h2>{routeSummary?.nombre ?? `Ruta ${route}`}</h2>
                      <Programacion user={user} route={route} />
                    </div>
                  )
                )}
              </div>
            </div>
          )}
        </section>
        <section id="tr-map" className="tr-map" aria-label="Mapa de Bagua" hidden={!showMap}>
          {mapOpened && (
            <Suspense
              fallback={
                <p className="tr-loading" role="status">
                  Cargando mapa…
                </p>
              }
            >
              <MapWorkspace
                visible={showMap}
                mapOnly={composition === 'mapa'}
                embedded={composition === 'ambos'}
              />
            </Suspense>
          )}
        </section>
      </div>
    </section>
  );
}
