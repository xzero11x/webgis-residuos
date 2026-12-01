import type { CSSProperties } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { Keyboard } from 'lucide-react';
import { ADMIN, AVAILABLE, HELP, sectionFor, type Section } from './sections';

const accent = (id: string) => ({ '--accent': `var(--accent-${id})` }) as CSSProperties;

function RailItem({
  section,
  active,
  to,
  small,
}: {
  section: Section;
  active: boolean;
  to: string;
  small?: boolean;
}) {
  const Icon = section.icon;
  return (
    <Link
      to={to}
      className={`pr-rail-item${active ? ' is-active' : ''}${small ? ' is-small' : ''}`}
      aria-current={active ? 'page' : undefined}
      aria-keyshortcuts={section.key}
      style={accent(section.id)}
    >
      {active && (
        <motion.span
          layoutId="pr-rail-active"
          className="pr-rail-active"
          transition={{ type: 'spring', stiffness: 520, damping: 40 }}
          aria-hidden="true"
        />
      )}
      <span className="pr-rail-icon" aria-hidden="true">
        <Icon size={small ? 17 : 19} strokeWidth={active ? 2.3 : 1.9} />
      </span>
      <span className="pr-rail-label">{section.label}</span>
      <span className="pr-rail-tip" aria-hidden="true">
        <strong>{section.label}</strong>
        {section.hint}
        {section.key && <kbd>{section.key}</kbd>}
      </span>
    </Link>
  );
}

// Barra lateral de escritorio: las seis secciones con su color, el indicador animado de dónde se
// está y, abajo, ayuda, administración y la lista de atajos. Volver a una sección retoma la
// página que se dejó abierta; tocar la sección activa lleva a su inicio.
export function Rail({
  memory,
  isAdmin,
  onShortcuts,
}: {
  memory: Record<string, string>;
  isAdmin: boolean;
  onShortcuts: () => void;
}) {
  const { pathname } = useLocation();
  const current = sectionFor(pathname).id;
  const target = (s: Section) => (s.id === current ? s.to : (memory[s.id] ?? s.to));
  return (
    <nav className="pr-rail" aria-label="Espacios de trabajo">
      <ul>
        {AVAILABLE.map((s) => (
          <li key={s.id}>
            <RailItem section={s} active={s.id === current} to={target(s)} />
          </li>
        ))}
      </ul>
      <ul className="pr-rail-end">
        {isAdmin && (
          <li>
            <RailItem section={ADMIN} active={current === ADMIN.id} to={target(ADMIN)} small />
          </li>
        )}
        <li>
          <RailItem section={HELP} active={current === HELP.id} to={target(HELP)} small />
        </li>
        <li>
          <button
            type="button"
            className="pr-rail-item is-small"
            onClick={onShortcuts}
            aria-keyshortcuts="?"
          >
            <span className="pr-rail-icon" aria-hidden="true">
              <Keyboard size={17} strokeWidth={1.9} />
            </span>
            <span className="pr-rail-label">Atajos</span>
            <span className="pr-rail-tip" aria-hidden="true">
              <strong>Atajos de teclado</strong>
              Moverse sin el ratón
              <kbd>?</kbd>
            </span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
