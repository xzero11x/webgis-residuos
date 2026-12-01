import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { AVAILABLE } from './sections';

const KEYS: [string, string][] = [
  ...AVAILABLE.map((s): [string, string] => [s.key!, `Ir a ${s.label}`]),
  ['/', 'Buscar predio, persona, ruta o lugar (también Ctrl + K)'],
  ['M', 'Plegar o mostrar el panel para ver el mapa completo'],
  ['Esc', 'Cerrar el panel y volver al mapa'],
  ['?', 'Ver esta lista'],
];

/** Lista de atajos de teclado, en una tarjeta sobre la pantalla. */
export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="pr-shortcuts-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.section
            className="pr-shortcuts"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pr-shortcuts-title"
            data-state="open"
            initial={{ y: 16, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 8, opacity: 0, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 460, damping: 36 }}
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <h2 id="pr-shortcuts-title">Atajos de teclado</h2>
              <button
                type="button"
                className="pr-panel-button"
                onClick={onClose}
                aria-label="Cerrar"
                autoFocus
              >
                <X size={16} />
              </button>
            </header>
            <p>Funcionan mientras no se esté escribiendo en un campo.</p>
            <dl>
              {KEYS.map(([key, text]) => (
                <div key={key}>
                  <dt>
                    <kbd>{key}</kbd>
                  </dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
