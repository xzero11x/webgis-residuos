import type { Map as MapLibreMap } from 'maplibre-gl';
import { Crosshair, Maximize2, Minus, PenLine, Plus } from 'lucide-react';
import { CENTER, URBAN_EXTENT } from '../config';

// Controles pequeños: zoom, centrar en Bagua, extensión urbana y correcciones.
export function MapControls({
  map,
  canEdit = false,
  correctionsOn = false,
  onToggleCorrections,
}: {
  map: MapLibreMap | null;
  canEdit?: boolean;
  correctionsOn?: boolean;
  onToggleCorrections?: () => void;
}) {
  const disabled = !map;
  return (
    <div className="bm-controls" role="toolbar" aria-label="Navegación del mapa">
      <button
        type="button"
        aria-label="Acercar"
        title="Acercar"
        disabled={disabled}
        onClick={() => map?.zoomIn({ duration: 350 })}
      >
        <Plus size={18} />
      </button>
      <button
        type="button"
        aria-label="Alejar"
        title="Alejar"
        disabled={disabled}
        onClick={() => map?.zoomOut({ duration: 350 })}
      >
        <Minus size={18} />
      </button>
      <span className="bm-controls-sep" aria-hidden="true" />
      <button
        type="button"
        aria-label="Centrar en Bagua"
        title="Centrar en Bagua"
        disabled={disabled}
        onClick={() => map?.flyTo({ center: CENTER, zoom: 16.2, duration: 900, essential: true })}
      >
        <Crosshair size={18} />
      </button>
      <button
        type="button"
        aria-label="Ver la extensión urbana"
        title="Ver la extensión urbana"
        disabled={disabled}
        onClick={() => map?.fitBounds(URBAN_EXTENT, { padding: 24, duration: 900 })}
      >
        <Maximize2 size={17} />
      </button>
      {canEdit && (
        <>
          <span className="bm-controls-sep" aria-hidden="true" />
          <button
            type="button"
            className="bm-controls-3d"
            data-testid="bm-corregir-boton"
            aria-pressed={correctionsOn}
            aria-label="Corregir el mapa"
            title="Corregir el mapa: ocultar lo que no existe, mover lugares o agregar edificaciones"
            onClick={onToggleCorrections}
          >
            <PenLine size={16} />
            <span>Corregir</span>
          </button>
        </>
      )}
    </div>
  );
}
