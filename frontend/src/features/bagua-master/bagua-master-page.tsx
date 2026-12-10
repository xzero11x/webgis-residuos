import { ExploreViews } from './components/explore-views';
import { WorkspaceEdits } from '@/features/gestion/workspace-edits';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { management } from '@/features/gestion/api';
import { usesCloudflareSession } from '@/config/env';
import { SpatialReview } from './components/spatial-review';
import { TerritoryPins } from '@/features/product/territory-pins';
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

const recordKeys = [
  'predio',
  'persona',
  'unidad',
  'ruta',
  'ficha',
  'espacial',
  'edificio_revision',
];

export function BaguaMasterPage({
  visible = true,
  mapOnly = false,
  embedded = false,
}: {
  visible?: boolean;
  mapOnly?: boolean;
  embedded?: boolean;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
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
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [correctionsOn, setCorrectionsOn] = useState(false);
  const [drawing, setDrawing] = useState<MapDrawing | null>(null);
  const corrections = useMapCorrections();
  const canEdit = useCanEditMap();
  const [failed, setFailed] = useState(false);
  const routeCode = searchParams.get('ruta') ?? '';
  const routesOn = Boolean(routeCode) || searchParams.get('explorar') === 'rutas';
  const framedRoute = useRef('');
  const complementMap = useBaguaMasterComplement(true);
  const infrastructure = useInfrastructure();
  // Las rutas se piden solo al activarlas: abrir BAGUA MASTER no cuesta nada extra.
  const routeList = useBaguaMasterRoutes(routesOn);
  const routeMap = useBaguaMasterRouteMap(routesOn);

  const selectRoute = useCallback(
    (code: string) => {
      setSelection(null);
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        recordKeys.forEach((key) => next.delete(key));
        if (code) next.set('ruta', code);
        if (mapOnly) next.set('composicion', 'mapa');
        next.set('explorar', 'rutas');
        return next;
      });
    },
    [mapOnly, setSearchParams],
  );
  useEffect(() => {
    if (!routeCode) framedRoute.current = '';
    if (!visible || !map || !routeCode || framedRoute.current === routeCode) return;
    const route = routeList.data?.rutas.find((item) => item.codigo === routeCode);
    if (!route) return;
    framedRoute.current = routeCode;
    map.resize();
    map.fitBounds(route.bbox, { padding: 72, maxZoom: 17, duration: 700 });
  }, [map, routeCode, routeList.data, visible]);
  const toggleRoutes = useCallback(() => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('ruta');
      if (mapOnly) next.set('composicion', 'mapa');
      next.set('explorar', routesOn ? 'territorio' : 'rutas');
      return next;
    });
  }, [mapOnly, routesOn, setSearchParams]);
  // Con un elemento de Overture seleccionado se ve su ficha; las rutas siguen dibujadas.
  const selectElement = useCallback(
    (next: Selection | null) => {
      if (spatialReview) {
        if (next?.tabla === 'edificio') chooseSpatialBuilding(next.id);
        return;
      }
      setSelection(next);
      if (next && (administrativeId || personId || routeCode))
        setSearchParams((previous) => {
          const params = new URLSearchParams(previous);
          recordKeys.forEach((key) => params.delete(key));
          if (mapOnly) params.set('composicion', 'mapa');
          return params;
        });
    },
    [
      administrativeId,
      personId,
      routeCode,
      spatialReview,
      chooseSpatialBuilding,
      mapOnly,
      setSearchParams,
    ],
  );
  const building = selection?.tabla === 'edificio' ? selection.id : '';
  const related = useQuery({
    queryKey: ['gestion', 'edificio-predios', building],
    queryFn: ({ signal }) =>
      management<{ items: { id: string; archivado: boolean }[] }>(
        `/espacial/edificios/${encodeURIComponent(building)}/predios`,
        'GET',
        undefined,
        signal,
      ),
    enabled: Boolean(
      building && !usesCloudflareSession && !administrativeId && !personId && !routeCode,
    ),
    retry: false,
  });
  useEffect(() => {
    if (administrativeId || personId || routeCode || related.data?.items.length !== 1) return;
    const [record] = related.data.items;
    if (!record || record.archivado) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la selección se transfiere de la geometría al predio
    setSelection(null);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set('predio', record.id);
        next.delete('composicion');
        return next;
      },
      { replace: true },
    );
  }, [administrativeId, personId, related.data, routeCode, setSearchParams]);

  // Entradas desde la búsqueda universal: se ejecutan una vez y se retiran del URL.
  const placeIntent = searchParams.get('lugar');
  useEffect(() => {
    if (!visible || !map || !placeIntent) return;
    const [tabla, id] = placeIntent.split(':');
    const x = Number(searchParams.get('x'));
    const y = Number(searchParams.get('y'));
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        ['lugar', 'x', 'y', ...recordKeys].forEach((key) => next.delete(key));
        if (mapOnly) next.set('composicion', 'mapa');
        return next;
      },
      { replace: true },
    );
    if (!tabla || !id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consume una entrada de URL de un solo uso y mueve el mapa
    setSelection({ tabla: tabla as BaguaMasterTable, id });
    if (Number.isFinite(x) && Number.isFinite(y))
      map.flyTo({ center: [x, y], zoom: 17.5, duration: 900, essential: true });
  }, [map, mapOnly, placeIntent, searchParams, setSearchParams, visible]);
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
            routes={{ visible: routesOn, selected: routeCode, data: routeMap.data }}
            onSelectRoute={selectRoute}
            onSelect={selectElement}
            onMap={setMap}
            onFailure={onFailure}
          />
          <MapControls
            map={map}
            canEdit={canEdit && !embedded && !administrativeId}
            correctionsOn={correctionsOn}
            onToggleCorrections={() => {
              setCorrectionsOn((on) => !on);
              setDrawing(null);
              setSelection(null);
            }}
          />
          {(!embedded || !administrativeId) && (
            <ExploreViews routesOn={routesOn} onRoutes={toggleRoutes} />
          )}
          <TerritoryPins
            map={map}
            visible={visible && !spatialReview}
            predio={administrativeId ?? ''}
            person={personId ?? ''}
          />
          {failed && (
            <div className="bm-failure" role="alert">
              No se pudo cargar la cartografía de BAGUA MASTER. El resto de la aplicación sigue
              disponible.
            </div>
          )}
          {correctionsOn && !selection && !administrativeId && !personId && (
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
          {routesOn &&
            !routeCode &&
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
      </div>
    </>
  );
}

export { BaguaMasterPage as Component };
