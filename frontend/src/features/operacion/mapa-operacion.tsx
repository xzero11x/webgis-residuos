import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GeoJSONSource, LngLatBoundsLike, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { Map as MapIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { loadMapRuntime } from '@/features/bagua-master/map/runtime';
import { buildStyle } from '@/features/bagua-master/map/style';
import { API_BASE, CENTER } from '@/features/bagua-master/config';
import { useWorkspace, workInset } from '@/features/product/workspace/workspace-context';
import type { Situacion } from './tipos';

// Mapa de la operación: cada ruta coloreada por cómo va hoy (verde terminada, azul en ruta, rojo
// con problema, gris aún no sale) y la última posición registrada de cada vehículo. En escritorio
// se dibuja en el mapa principal, detrás del panel; en el celular, en un mapa propio.

export interface RutaEnMapa {
  id: string;
  ruta: string;
  nombre: string;
  situacion: Situacion;
  lon: number | null;
  lat: number | null;
  horaInicio: string;
}
interface Traces {
  trazos: GeoJSON.FeatureCollection<GeoJSON.MultiLineString, { ruta: string }>;
}
interface Props {
  rutas: RutaEnMapa[];
  selected: string | null;
  onSelect: (id: string) => void;
}
const TONE: Partial<Record<Situacion, string>> = {
  completada: '#15803d',
  en_curso: '#0070f3',
  interrumpida: '#dc2626',
  sin_iniciar: '#dc2626',
  no_ejecutada: '#dc2626',
  suspendida: '#d97706',
};
const NEUTRAL = '#9ca3af';
const PRIORITY: Situacion[] = [
  'en_curso',
  'interrumpida',
  'sin_iniciar',
  'por_iniciar',
  'completada',
  'no_ejecutada',
  'suspendida',
  'pendiente',
  'programada',
];
const SOURCE = 'op-rutas';
const LAYERS = ['op-rutas-borde', 'op-rutas'];

function useTraces() {
  return useQuery({
    queryKey: ['bagua-master', 'rutas-mapa'],
    queryFn: async ({ signal }) => {
      const response = await fetch(`${API_BASE}/rutas/mapa`, { signal });
      if (!response.ok) throw new Error('Sin trazos');
      return (await response.json()) as Traces;
    },
    staleTime: Infinity,
  });
}

/** Trazos de las rutas de hoy con el color de su situación; la elegida, más gruesa. */
function routeFeatures(traces: Traces, rutas: RutaEnMapa[], selected: string | null) {
  const byRoute = new Map<string, RutaEnMapa>();
  for (const r of [...rutas].sort(
    (a, b) => PRIORITY.indexOf(a.situacion) - PRIORITY.indexOf(b.situacion),
  ))
    if (!byRoute.has(r.ruta)) byRoute.set(r.ruta, r);
  const chosen = rutas.find((r) => r.id === selected)?.ruta;
  return traces.trazos.features
    .filter((f) => byRoute.has(f.properties.ruta))
    .map((f) => {
      const r = byRoute.get(f.properties.ruta)!;
      const focus = !chosen || chosen === f.properties.ruta;
      return {
        ...f,
        properties: {
          ruta: f.properties.ruta,
          color: TONE[r.situacion] ?? NEUTRAL,
          ancho: chosen === f.properties.ruta ? 6 : 3.5,
          ancho_borde: chosen === f.properties.ruta ? 10 : 6,
          opacidad: focus ? 0.95 : 0.25,
        },
      };
    });
}

function addLayers(map: MapLibreMap) {
  if (map.getSource(SOURCE)) return;
  map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'op-rutas-borde',
    type: 'line',
    source: SOURCE,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': ['get', 'ancho_borde'] },
  });
  map.addLayer({
    id: 'op-rutas',
    type: 'line',
    source: SOURCE,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['get', 'ancho'],
      'line-opacity': ['get', 'opacidad'],
    },
  });
}

function removeLayers(map: MapLibreMap) {
  try {
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  } catch {
    /* el mapa ya se cerró */
  }
}

/** Marcadores con la última posición de cada vehículo que sigue en la calle. */
function useVehicleMarkers(
  map: MapLibreMap | null,
  ready: boolean,
  rutas: RutaEnMapa[],
  selected: string | null,
  onSelect: (id: string) => void,
) {
  const markers = useRef<Marker[]>([]);
  useEffect(() => {
    if (!ready || !map) return;
    let cancelled = false;
    void loadMapRuntime().then((maplibre) => {
      if (cancelled) return;
      markers.current.forEach((m) => m.remove());
      markers.current = rutas
        .filter((r) => r.lon !== null && r.lat !== null && r.situacion !== 'completada')
        .map((r) => {
          const pin = document.createElement('button');
          pin.type = 'button';
          pin.className = `op-vehiculo${r.id === selected ? ' is-activo' : ''}`;
          pin.style.setProperty('--tono', TONE[r.situacion] ?? NEUTRAL);
          pin.textContent = r.nombre.split(' · ').at(-1) ?? r.nombre;
          pin.setAttribute('aria-label', `Última posición de ${r.nombre}`);
          // El clic elige la ruta y no llega al mapa (no abre la ficha del edificio de abajo).
          pin.addEventListener('click', (event) => {
            event.stopPropagation();
            onSelect(r.id);
          });
          return new maplibre.Marker({ element: pin }).setLngLat([r.lon!, r.lat!]).addTo(map);
        });
    });
    return () => {
      cancelled = true;
    };
  }, [map, ready, rutas, selected, onSelect]);
  useEffect(
    () => () => {
      markers.current.forEach((m) => m.remove());
      markers.current = [];
    },
    [],
  );
}

/** Límites de un conjunto de trazos, para encuadrarlos. */
function boundsOf(features: GeoJSON.Feature<GeoJSON.MultiLineString>[]): LngLatBoundsLike | null {
  const points = features.flatMap((f) => f.geometry.coordinates.flat());
  if (!points.length) return null;
  const xs = points.map((p) => p[0]!);
  const ys = points.map((p) => p[1]!);
  return [
    [Math.min(...xs), Math.min(...ys)],
    [Math.max(...xs), Math.max(...ys)],
  ];
}

function Legend() {
  return (
    <ul className="op-mapa-leyenda" aria-label="Colores de las rutas">
      <li style={{ '--tono': TONE.completada } as React.CSSProperties}>Terminada</li>
      <li style={{ '--tono': TONE.en_curso } as React.CSSProperties}>En ruta</li>
      <li style={{ '--tono': TONE.interrumpida } as React.CSSProperties}>Con problema</li>
      <li style={{ '--tono': NEUTRAL } as React.CSSProperties}>Aún no sale</li>
    </ul>
  );
}

// Escritorio: las rutas se dibujan en el mapa grande, detrás del panel; elegir una la encuadra.
function OnMainMap({ map, rutas, selected, onSelect }: Props & { map: MapLibreMap | null }) {
  const traces = useTraces();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!map) return;
    addLayers(map);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- las capas ya existen en el mapa principal
    setReady(true);
    return () => {
      setReady(false);
      removeLayers(map);
    };
  }, [map]);
  useEffect(() => {
    if (!ready || !map || !traces.data) return;
    (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: routeFeatures(traces.data, rutas, selected),
    });
  }, [map, ready, traces.data, rutas, selected]);
  useVehicleMarkers(map, ready, rutas, selected, onSelect);

  const frame = useCallback(
    (only: string | null) => {
      if (!map || !traces.data) return;
      const wanted = new Set(rutas.filter((r) => (only ? r.id === only : true)).map((r) => r.ruta));
      const bounds = boundsOf(
        traces.data.trazos.features.filter((f) => wanted.has(f.properties.ruta)),
      );
      if (!bounds) return;
      map.fitBounds(bounds, {
        padding: { top: 60, right: 70, bottom: 50, left: workInset('left') + 50 },
        maxZoom: 16.5,
        duration: 900,
        essential: true,
      });
    },
    [map, traces.data, rutas],
  );
  // Elegir una ruta de la lista la encuadra a la vista, al lado del panel.
  useEffect(() => {
    if (selected) frame(selected);
  }, [selected, frame]);

  return (
    <div className="op-mapa is-principal" data-testid="op-mapa">
      <p>
        <MapIcon size={16} aria-hidden="true" />
        <span>
          Las rutas de hoy están dibujadas en el mapa, junto a este panel. Elige una ruta de la
          lista para ubicarla; los vehículos en la calle muestran su última posición.
        </span>
      </p>
      <Legend />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => frame(null)}
        disabled={!traces.data || !map}
      >
        Ver todas las rutas de hoy
      </Button>
    </div>
  );
}

// Celular: mapa propio, liviano, solo con las rutas del día.
function OwnMap({ rutas, selected, onSelect }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const traces = useTraces();

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    let disposed = false;
    let cleanup = () => {};
    void loadMapRuntime().then((maplibre) => {
      if (disposed) return;
      const instance = new maplibre.Map({
        container: node,
        style: buildStyle('positron'),
        center: CENTER,
        zoom: 13.6,
        attributionControl: { compact: true },
        fadeDuration: 0,
        cooperativeGestures: true,
      });
      instance.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
      instance.on('load', () => {
        // Atribución plegada: se abre con el botón (i) y no tapa el mapa.
        node.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
        addLayers(instance);
        setMap(instance);
        setReady(true);
      });
      const observer = new ResizeObserver(() => instance.resize());
      observer.observe(node);
      cleanup = () => {
        observer.disconnect();
        instance.remove();
      };
    });
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  useEffect(() => {
    if (!ready || !map || !traces.data) return;
    (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: routeFeatures(traces.data, rutas, selected),
    });
  }, [map, ready, traces.data, rutas, selected]);
  useVehicleMarkers(map, ready, rutas, selected, onSelect);

  return (
    <div className="op-mapa" data-testid="op-mapa">
      <div
        ref={element}
        className="op-mapa-lienzo"
        role="img"
        aria-label="Mapa de las rutas de hoy"
      />
      <Legend />
    </div>
  );
}

export function OperacionMapa(props: Props) {
  const { persistent, map } = useWorkspace();
  return persistent ? <OnMainMap {...props} map={map} /> : <OwnMap {...props} />;
}
