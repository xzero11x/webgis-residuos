import { createContext, useContext } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

// Puente entre la carcasa y el mapa principal. En pantallas anchas el mapa vive detrás de todo
// y cada sección se abre como panel flotante encima: el mapa nunca se mueve ni se achica. Las
// secciones que necesitan dibujar (Operación, por ejemplo) usan este mismo mapa.

export interface WorkspaceValue {
  /** true en escritorio: el mapa queda fijo detrás de los paneles. */
  persistent: boolean;
  /** Mapa principal ya cargado (solo en modo persistente). */
  map: MapLibreMap | null;
  setMap: (map: MapLibreMap | null) => void;
  /** Hay un panel de sección abierto (no minimizado) encima del mapa. */
  panelOpen: boolean;
}

export const WorkspaceContext = createContext<WorkspaceValue>({
  persistent: false,
  map: null,
  setMap: () => {},
  panelOpen: false,
});

export const useWorkspace = () => useContext(WorkspaceContext);

/**
 * Espacio ocupado por los paneles flotantes a cada lado del mapa, en píxeles. Las animaciones de
 * cámara lo suman a su margen para que lo buscado no quede tapado. Se lee al momento de mover
 * la cámara; cambiarlo no mueve el mapa.
 */
const insets = { left: 0, right: 0 };
export function setWorkInset(side: 'left' | 'right', px: number) {
  insets[side] = Math.max(0, Math.round(px));
}
export function workInset(side: 'left' | 'right') {
  return insets[side];
}

const DESKTOP = '(min-width: 900px)';
export function isDesktop() {
  return typeof window !== 'undefined' && window.matchMedia(DESKTOP).matches;
}
export { DESKTOP as DESKTOP_QUERY };
