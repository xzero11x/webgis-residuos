import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, X } from 'lucide-react';
import { setWorkInset } from './workspace-context';
import { usePanelSize } from './workspace-hooks';
import type { Section } from './sections';

const SPRING = { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 } as const;

/**
 * Panel de la sección abierta, flotando sobre el mapa a la izquierda. Se puede ensanchar, plegar
 * a una pestaña para ver el mapa completo o cerrar (vuelve a Explorar). El mapa de abajo no se
 * mueve: las capas y fichas que están a la izquierda se corren lo justo para no quedar tapadas.
 */
export function WorkPanel({
  section,
  subtitle,
  contentKey,
  minimized,
  onMinimize,
  closeTo,
  children,
}: {
  section: Section;
  subtitle: string | null;
  contentKey: string;
  minimized: boolean;
  onMinimize: (value: boolean) => void;
  closeTo: string;
  children: ReactNode;
}) {
  const [size, setSize] = usePanelSize(section.id, section.size);
  const panel = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const Icon = section.icon;
  const wide = size === 'amplio';

  // Informa cuánto ocupa el panel para correr los controles del mapa y la cámara.
  useLayoutEffect(() => {
    const node = panel.current;
    const host = node?.closest<HTMLElement>('.pr-workspace');
    if (minimized || !node || !host) return;
    const update = () => {
      // offsetWidth ignora la escala de la animación de entrada: es el ancho final.
      const width = node.offsetWidth + 12;
      host.style.setProperty('--pr-panel-inset', `${Math.round(width)}px`);
      setWorkInset('left', width);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => {
      observer.disconnect();
      host.style.setProperty('--pr-panel-inset', '0px');
      setWorkInset('left', 0);
    };
  }, [minimized]);

  // Cada página nueva empieza arriba; cambiar de pestaña dentro de la misma página no.
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
  }, [contentKey]);

  const style = { '--accent': `var(--accent-${section.id})` } as CSSProperties;
  return (
    <AnimatePresence mode="popLayout" propagate>
      {minimized ? (
        <motion.button
          key="tab"
          type="button"
          className="pr-panel-tab"
          style={style}
          onClick={() => onMinimize(false)}
          initial={{ x: -40, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: -40, opacity: 0 }}
          transition={SPRING}
          aria-label={`Mostrar el panel de ${section.label}`}
          aria-keyshortcuts="M"
        >
          <Icon size={17} aria-hidden="true" />
          <span>{section.label}</span>
          <ChevronRight size={15} aria-hidden="true" />
        </motion.button>
      ) : (
        <motion.aside
          key="panel"
          ref={panel}
          className={`pr-panel${wide ? ' is-wide' : ''}`}
          style={style}
          aria-label={`Panel de ${section.label}`}
          data-testid="pr-panel"
          initial={{ x: -48, opacity: 0, scale: 0.985 }}
          animate={{ x: 0, opacity: 1, scale: 1 }}
          exit={{ x: -48, opacity: 0, scale: 0.985 }}
          transition={SPRING}
        >
          <header className="pr-panel-head">
            <span className="pr-panel-icon" aria-hidden="true">
              <Icon size={17} />
            </span>
            <div className="pr-panel-title">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={`${section.id}-${subtitle ?? ''}`}
                  initial={{ y: 8, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -8, opacity: 0 }}
                  transition={{ duration: 0.18 }}
                >
                  <strong>{section.label}</strong>
                  {subtitle && <small>{subtitle}</small>}
                </motion.div>
              </AnimatePresence>
            </div>
            <div className="pr-panel-actions">
              <button
                type="button"
                className="pr-panel-button"
                onClick={() => setSize(wide ? 'normal' : 'amplio')}
                aria-label={wide ? 'Reducir el panel' : 'Ampliar el panel'}
                title={wide ? 'Reducir el panel (ver más mapa)' : 'Ampliar el panel'}
              >
                {wide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              <button
                type="button"
                className="pr-panel-button"
                onClick={() => onMinimize(true)}
                aria-label="Plegar el panel y ver el mapa"
                title="Plegar el panel y ver el mapa (M)"
                aria-keyshortcuts="M"
              >
                <ChevronLeft size={16} />
              </button>
              <Link
                to={closeTo}
                className="pr-panel-button"
                aria-label="Cerrar el panel y volver al mapa"
                title="Cerrar y volver al mapa (Esc)"
                aria-keyshortcuts="Escape"
              >
                <X size={16} />
              </Link>
            </div>
          </header>
          <div className="pr-panel-body" ref={scroll}>
            <motion.div
              key={contentKey}
              className="pr-panel-content"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            >
              {children}
            </motion.div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
