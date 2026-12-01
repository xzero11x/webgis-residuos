import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { sectionFor, type PanelSize } from './sections';

/** Coincidencia de una media query que sigue los cambios de tamaño de la ventana. */
export function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', notify);
      return () => list.removeEventListener('change', notify);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

const MEMORY_KEY = 'bagua-ultimas-paginas';
function readMemory(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(MEMORY_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/**
 * Última página visitada en cada sección (ruta y filtros). Al volver a una sección se retoma
 * donde se dejó; tocar de nuevo la sección activa lleva a su inicio. Dura lo que la pestaña.
 */
export function useSectionMemory() {
  const location = useLocation();
  const [memory, setMemory] = useState(readMemory);
  useEffect(() => {
    const id = sectionFor(location.pathname).id;
    const url = `${location.pathname}${location.search}`;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- registra la página actual de la sección al navegar
    setMemory((current) => {
      if (current[id] === url) return current;
      const next = { ...current, [id]: url };
      try {
        sessionStorage.setItem(MEMORY_KEY, JSON.stringify(next));
      } catch {
        /* sin almacenamiento: la memoria dura solo mientras la página siga abierta */
      }
      return next;
    });
  }, [location.pathname, location.search]);
  return memory;
}

const SIZE_KEY = 'bagua-ancho-panel';
function readSizes(): Record<string, PanelSize> {
  try {
    return JSON.parse(localStorage.getItem(SIZE_KEY) ?? '{}') as Record<string, PanelSize>;
  } catch {
    return {};
  }
}

/** Ancho elegido para el panel de cada sección; se recuerda en este equipo. */
export function usePanelSize(section: string, fallback: PanelSize) {
  const [sizes, setSizes] = useState(readSizes);
  const size = sizes[section] ?? fallback;
  const setSize = useCallback(
    (next: PanelSize) =>
      setSizes((current) => {
        const updated = { ...current, [section]: next };
        try {
          localStorage.setItem(SIZE_KEY, JSON.stringify(updated));
        } catch {
          /* preferencia solo para esta sesión */
        }
        return updated;
      }),
    [section],
  );
  return [size, setSize] as const;
}

/** El foco está en un campo de texto o en un control que usa el teclado por sí mismo. */
export function typingInto(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return !!target.closest('input, textarea, select, [role="combobox"], [role="textbox"]');
}

/** Hay un diálogo o menú abierto: el teclado le pertenece a él. */
export function overlayOpen() {
  return !!document.querySelector(
    '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="alertdialog"], [role="listbox"], [data-radix-popper-content-wrapper]',
  );
}
