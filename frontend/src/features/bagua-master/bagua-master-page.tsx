import { UnitReference } from './components/unit-reference';
import { ExploreViews } from './components/explore-views';
import { WorkspaceEdits } from '@/features/gestion/workspace-edits';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, useMatch, useSearchParams, type SetURLSearchParams } from 'react-router-dom';
import { FichaPersona, FichaPredio } from './components/ficha-lugar';
import { management } from '@/features/gestion/api';
import { usesCloudflareSession } from '@/config/env';
import { SpatialReview } from './components/spatial-review';
import { legacyWorkTarget } from '@/features/product/legacy';
import { useWorkspace, workInset } from '@/features/product/workspace/workspace-context';
import '@/features/gestion/gestion.css';
import type { Map as MapLibreMap } from 'maplibre-gl';
import './bagua-master.css';
import { MapControls } from './components/map-controls';
import { InfoPanel } from './components/info-panel';
import { RoutesPanel } from './components/routes-panel';
import { CorrectionsPanel, DrawBar } from './components/map-corrections';
import { useCanEditMap, useMapCorrections } from './hooks/use-map-corrections';
import {
  useBaguaMasterRouteMap,
  useBaguaMasterComplement,
  useInfrastructure,
  useBaguaMasterRoutes,
} from './hooks/use-bagua-master';
import { DEFAULT_THEME } from './map/themes';
import { BaguaMasterMap } from './map/bagua-master-map';
import type { BaguaMasterTable, LngLat, MapDrawing, Selection } from './types';

const NO_PARAMS = new URLSearchParams();
const ignoreParams: SetURLSearchParams = () => {};

// Página del módulo BAGUA MASTER (/bagua-master). Se carga de forma diferida y no depende
// de ningún componente, estado ni consulta del mapa municipal. En escritorio queda fija detrás
// de los paneles de las demás secciones: entonces solo atiende el URL cuando se está en Explorar.
export function BaguaMasterPage() {
  const workspace = useWorkspace();
  const onIndex = !!useMatch({ path: '/bagua-master/mapa', end: true });
  const exploring = !workspace.persistent || onIndex;
  const [urlParams, setUrlParams] = useSearchParams();
  const searchParams = exploring ? urlParams : NO_PARAMS;
  const setSearchParams = exploring ? setUrlParams : ignoreParams;
  const legacy = legacyWorkTarget(searchParams);
  const administrativeId = searchParams.get('predio');
  const personId = searchParams.get('persona');
  const spatialReview = !!administrativeId && searchParams.get('espacial') === 'revision';
  const spatialBuilding = searchParams.get('edificio_revision');
  const chooseSpatialBuilding = useCallback(
    (id: string) =>
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.set('edificio_revision', id);
        return next;
      }),
    [setSearchParams],
  );
  const [map, setLocalMap] = useState<MapLibreMap | null>(null);
  const shareMap = workspace.setMap;
  const setMap = useCallback(
    (next: MapLibreMap | null) => {
      setLocalMap(next);
      shareMap(next);
    },
    [shareMap],
  );
  const [selection, setSelection] = useState<Selection | null>(null);
  const [correctionsOn, setCorrectionsOn] = useState(false);
  const [drawing, setDrawing] = useState<MapDrawing | null>(null);
  const corrections = useMapCorrections();
  const canEdit = useCanEditMap();
  const [failed, setFailed] = useState(false);
  const [routesOn, setRoutesOn] = useState(searchParams.get('explorar') === 'rutas');
  const [routeCode, setRouteCode] = useState('');
  const complementMap = useBaguaMasterComplement(true);
  const infrastructure = useInfrastructure();
  // Las rutas se piden solo al activarlas: abrir BAGUA MASTER no cuesta nada extra.
  const routeList = useBaguaMasterRoutes(routesOn);
  const routeMap = useBaguaMasterRouteMap(routesOn);

  const clearAdministrative = useCallback(() => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('predio');
        next.delete('unidad');
        next.delete('ficha');
        next.delete('persona');
        next.delete('espacial');
        next.delete('edificio_revision');
        next.delete('desde_persona');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const selectRoute = useCallback(
    (code: string) => {
      clearAdministrative();
      setRouteCode(code);
      if (!code) return;
      setSelection(null);
      const route = routeList.data?.rutas.find((r) => r.codigo === code);
      if (!map || !route) return;
      const narrow = window.matchMedia('(max-width: 767px)').matches;
      map.fitBounds(
        [
          [route.bbox[0], route.bbox[1]],
          [route.bbox[2], route.bbox[3]],
        ],
        {
          padding: narrow
            ? { top: 70, right: 56, bottom: Math.round(window.innerHeight * 0.5), left: 24 }
            : { top: 60, right: 80, bottom: 60, left: workInset('left') + 380 },
          maxZoom: 17,
          duration: 900,
          essential: true,
        },
      );
    },
    [map, routeList.data, clearAdministrative],
  );
  const toggleRoutes = useCallback(() => {
    clearAdministrative();
    setRoutesOn((on) => !on);
    setRouteCode('');
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('explorar', routesOn ? 'territorio' : 'rutas');
      return next;
    });
  }, [clearAdministrative, routesOn, setSearchParams]);
  // Con un elemento de Overture seleccionado se ve su ficha; las rutas siguen dibujadas.
  const selectElement = useCallback(
    (next: Selection | null) => {
      if (spatialReview) {
        if (next?.tabla === 'edificio') chooseSpatialBuilding(next.id);
        return;
      }
      if (next) clearAdministrative();
      setSelection(next);
      // Una casa con predio registrado abre directamente la ficha del predio: quién vive, cuándo
      // pasa el camión y qué hace; la ficha técnica del edificio queda para lo que no tiene predio.
      if (usesCloudflareSession || next?.tabla !== 'edificio') return;
      void management<{ items: { id: string }[] }>(
        `/espacial/edificios/${encodeURIComponent(next.id)}/predios`,
      )
        .then(({ items }) => {
          const predio = items[0]?.id;
          if (!predio) return;
          setSelection((current) => (current?.id === next.id ? null : current));
          setSearchParams((previous) => {
            const params = new URLSearchParams(previous);
            params.delete('persona');
            params.delete('unidad');
            params.set('predio', predio);
            return params;
          });
        })
        .catch(() => {});
    },
    [clearAdministrative, spatialReview, chooseSpatialBuilding, setSearchParams],
  );

  // Entradas desde la búsqueda universal: se ejecutan una vez y se retiran del URL.
  const placeIntent = searchParams.get('lugar');
  const routeIntent = searchParams.get('ruta');
  useEffect(() => {
    if (!map || !placeIntent) return;
    const [tabla, id] = placeIntent.split(':');
    const x = Number(searchParams.get('x'));
    const y = Number(searchParams.get('y'));
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        [
          'lugar',
          'x',
          'y',
          'predio',
          'unidad',
          'ficha',
          'persona',
          'espacial',
          'edificio_revision',
        ].forEach((key) => next.delete(key));
        return next;
      },
      { replace: true },
    );
    if (!tabla || !id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consume una entrada de URL de un solo uso y mueve el mapa
    setSelection({ tabla: tabla as BaguaMasterTable, id });
    if (Number.isFinite(x) && Number.isFinite(y))
      map.flyTo({ center: [x, y], zoom: 17.5, duration: 900, essential: true });
  }, [map, placeIntent, searchParams, setSearchParams]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la ruta pedida desde la búsqueda abre el panel de rutas
    if (routeIntent) setRoutesOn(true);
  }, [routeIntent]);
  useEffect(() => {
    if (!routeIntent || !map || !routeList.data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- selecciona la ruta pedida y retira la entrada del URL
    selectRoute(routeIntent);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('ruta');
        return next;
      },
      { replace: true },
    );
  }, [routeIntent, map, routeList.data, selectRoute, setSearchParams]);
  const onFailure = useCallback(() => setFailed(true), []);
  // Edición del mapa: cada clic ubica el lugar o agrega una esquina; Escape la cancela.
  const onDrawClick = useCallback(
    (point: LngLat) =>
      setDrawing((current) =>
        current?.tipo === 'mover'
          ? { ...current, punto: point }
          : current?.tipo === 'agregar'
            ? { ...current, puntos: [...current.puntos, point] }
            : current,
      ),
    [],
  );
  useEffect(() => {
    if (!drawing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawing(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawing]);

  if (legacy) return <Navigate to={legacy} replace />;

  return (
    <>
      <div className="bm-map-workspace">
        <section className="bm-stage" aria-label="Mapa urbano de Bagua">
          <BaguaMasterMap
            selection={selection}
            view="2d"
            theme={DEFAULT_THEME}
            showSimulated={false}
            complement={complementMap.data}
            corrections={corrections.data}
            infrastructure={infrastructure.data}
            drawing={drawing}
            onDrawClick={onDrawClick}
            routes={{ visible: routesOn && exploring, selected: routeCode, data: routeMap.data }}
            onSelectRoute={selectRoute}
            onSelect={selectElement}
            onMap={setMap}
            onFailure={onFailure}
          />
          <MapControls
            map={map}
            canEdit={canEdit}
            correctionsOn={correctionsOn}
            onToggleCorrections={() => {
              setCorrectionsOn((on) => !on);
              setDrawing(null);
              setSelection(null);
            }}
          />
          {exploring && (
            <ExploreViews
              routesOn={routesOn}
              onRoutes={toggleRoutes}
              onExplore={() => setSelection(null)}
            />
          )}
          {failed && (
            <div className="bm-failure" role="alert">
              No se pudo cargar la cartografía de BAGUA MASTER. El resto de la aplicación sigue
              disponible.
            </div>
          )}
          {exploring && correctionsOn && !selection && !administrativeId && !personId && (
            <CorrectionsPanel
              map={map}
              onClose={() => {
                setCorrectionsOn(false);
                setDrawing(null);
              }}
              onAddBuilding={() => setDrawing({ tipo: 'agregar', puntos: [] })}
            />
          )}
          {drawing && (
            <DrawBar
              key={drawing.tipo}
              drawing={drawing}
              onUndoPoint={() =>
                setDrawing((current) =>
                  current?.tipo === 'agregar'
                    ? { ...current, puntos: current.puntos.slice(0, -1) }
                    : current,
                )
              }
              onCancel={() => setDrawing(null)}
              onSaved={() => setDrawing(null)}
            />
          )}
          {exploring &&
            routesOn &&
            !correctionsOn &&
            !selection &&
            !administrativeId &&
            !personId && (
              <RoutesPanel
                routes={routeList.data}
                loading={routeList.isLoading}
                failed={routeList.isError || routeMap.isError}
                selected={routeCode}
                onSelect={selectRoute}
                onClose={toggleRoutes}
              />
            )}
          {selection && !administrativeId && !personId && (
            <InfoPanel
              key={`${selection.tabla}-${selection.id}`}
              selection={selection}
              onClose={() => setSelection(null)}
              canEdit={canEdit}
              onMove={(nombre) =>
                setDrawing({ tipo: 'mover', elementoId: selection.id, nombre, punto: null })
              }
            />
          )}
        </section>

        {administrativeId && searchParams.get('unidad') && !spatialReview && (
          <UnitReference predio={administrativeId} id={searchParams.get('unidad')!} />
        )}
        {administrativeId && !personId && !searchParams.get('unidad') && !spatialReview && (
          <FichaPredio
            key={administrativeId}
            id={administrativeId}
            map={map}
            onClose={() => {
              clearAdministrative();
              document.getElementById('bm-work-search')?.focus();
            }}
            onPersona={(id) =>
              setSearchParams((previous) => {
                const next = new URLSearchParams(previous);
                next.delete('predio');
                next.delete('unidad');
                next.set('persona', id);
                return next;
              })
            }
            back={
              searchParams.get('desde_persona')
                ? {
                    label: 'Volver a la persona',
                    go: () =>
                      setSearchParams((previous) => {
                        const next = new URLSearchParams(previous);
                        next.set('persona', next.get('desde_persona')!);
                        next.delete('desde_persona');
                        next.delete('predio');
                        return next;
                      }),
                  }
                : undefined
            }
          />
        )}
        {administrativeId && spatialReview && (
          <WorkspaceEdits>
            <SpatialReview
              key={administrativeId}
              id={administrativeId}
              map={map}
              selected={spatialBuilding}
              onSelect={chooseSpatialBuilding}
              onClose={() => {
                setSearchParams((previous) => {
                  const next = new URLSearchParams(previous);
                  next.delete('espacial');
                  next.delete('edificio_revision');
                  return next;
                });
              }}
            />
          </WorkspaceEdits>
        )}
        {personId && (
          <FichaPersona
            key={personId}
            id={personId}
            map={map}
            onClose={clearAdministrative}
            onPredio={(id, back = true) =>
              setSearchParams((previous) => {
                const next = new URLSearchParams(previous);
                if (back) next.set('desde_persona', next.get('persona') ?? '');
                next.delete('persona');
                next.set('predio', id);
                next.delete('unidad');
                next.delete('edificio_revision');
                return next;
              })
            }
          />
        )}
      </div>
    </>
  );
}

export { BaguaMasterPage as Component };
