import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Link, NavLink, useLocation, useMatch, useNavigate, useOutlet } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  KeyRound,
  LifeBuoy,
  LogOut,
  Map as MapIcon,
  MapPinned,
  Moon,
  Settings2,
  Sun,
} from 'lucide-react';
import { env, usesCloudflareSession } from '@/config/env';
import { management } from '@/features/gestion/api';
import { WorkspaceEdits } from '@/features/gestion/workspace-edits';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import { UniversalSearch } from './search';
import { useEnvironment, useSession } from './use-session';
import { Rail } from './workspace/rail';
import { AVAILABLE, pageTitle, sectionFor } from './workspace/sections';
import { ShortcutsHelp } from './workspace/shortcuts';
import { WorkPanel } from './workspace/work-panel';
import {
  DESKTOP_QUERY,
  setWorkInset,
  WorkspaceContext,
  type WorkspaceValue,
} from './workspace/workspace-context';
import {
  overlayOpen,
  typingInto,
  useMediaQuery,
  useSectionMemory,
} from './workspace/workspace-hooks';
import './product.css';
import './workspace/workspace.css';

// El mapa de Explorar, cargado aparte: en escritorio queda fijo detrás de todas las secciones.
const PersistentMap = lazy(() =>
  import('@/features/bagua-master/bagua-master-page').then((m) => ({
    default: m.BaguaMasterPage,
  })),
);

const THEME_KEY = 'bagua-theme';
function storedTheme(): 'light' | 'dark' {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === 'dark' || value === 'light') return value;
  } catch {
    /* sin almacenamiento: se usa la preferencia del sistema */
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark'>(storedTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return (
    <button
      type="button"
      className="pr-icon-button"
      aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
      onClick={() =>
        setTheme((current) => {
          const next = current === 'dark' ? 'light' : 'dark';
          try {
            localStorage.setItem(THEME_KEY, next);
          } catch {
            /* preferencia solo para esta sesión */
          }
          return next;
        })
      }
    >
      {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}

function UserMenu() {
  const session = useSession();
  const client = useQueryClient();
  const environment = useEnvironment(session.isSuccess);
  const user = session.data;
  const open = !!environment.data?.accesoLibre;
  async function logout() {
    await management('/salir', 'POST', {});
    client.removeQueries({ queryKey: ['gestion'] });
    if (usesCloudflareSession) {
      window.location.assign('/ingresar');
      return;
    }
    await client.invalidateQueries({ queryKey: ['gestion', 'sesion'] });
  }
  return (
    <div className="pr-header-end">
      {environment.data?.fixturesPermitidos && (
        <span className="pr-env-badge" title="Registros de ensayo, sin validez municipal">
          <span className="pr-dot" />
          <span className="pr-env-text">Demostración · datos sintéticos</span>
        </span>
      )}
      <ThemeToggle />
      {user ? (
        <Menu.Root>
          <Menu.Trigger className="pr-user" aria-label={`Cuenta de ${user.usuario}`}>
            <span className="pr-avatar" aria-hidden="true">
              {user.usuario.slice(0, 1).toUpperCase()}
            </span>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className="pr-menu" align="end" sideOffset={8} collisionPadding={12}>
              <div className="pr-menu-label">
                <strong>{user.nombre}</strong>
                {open
                  ? 'Acceso libre local · sin inicio de sesión'
                  : `${user.usuario} · ${user.rol}`}
              </div>
              <Menu.Separator className="pr-menu-sep" />
              {user.rol === 'administrador' && (
                <Menu.Item asChild className="pr-menu-item">
                  <Link
                    to={
                      usesCloudflareSession
                        ? '/bagua-master/administracion?vista=catalogos'
                        : '/bagua-master/administracion'
                    }
                  >
                    <Settings2 size={15} /> Administración
                  </Link>
                </Menu.Item>
              )}
              {!open && !usesCloudflareSession && (
                <Menu.Item asChild className="pr-menu-item">
                  <Link to="/bagua-master/administracion?vista=password">
                    <KeyRound size={15} /> Cambiar mi contraseña
                  </Link>
                </Menu.Item>
              )}
              {env.VITE_MUNICIPAL_MAP_ENABLED === 'true' && (
                <Menu.Item asChild className="pr-menu-item">
                  <Link to="/">
                    <MapIcon size={15} /> Mapa general · histórico
                  </Link>
                </Menu.Item>
              )}
              <Menu.Item asChild className="pr-menu-item">
                <Link to="/bagua-master/ayuda">
                  <LifeBuoy size={15} /> Ayuda y manual
                </Link>
              </Menu.Item>
              <Menu.Item asChild className="pr-menu-item">
                <Link to="/sistema">
                  <MapPinned size={15} /> Estado del sistema
                </Link>
              </Menu.Item>
              {!open && (
                <>
                  <Menu.Separator className="pr-menu-sep" />
                  <Menu.Item className="pr-menu-item" onSelect={() => void logout()}>
                    <LogOut size={15} /> Salir
                  </Menu.Item>
                </>
              )}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      ) : (
        !session.isPending && (
          <Link to="/bagua-master/expedientes" className="pr-user">
            Ingresar
          </Link>
        )
      )}
    </div>
  );
}

// Marca el espacio con cambios sin guardar cuando se edita un formulario protegido.
function MainRegion({
  className,
  regionRef,
  children,
}: {
  className: string;
  regionRef?: React.Ref<HTMLElement>;
  children: ReactNode;
}) {
  const edits = useWorkspaceEdits();
  return (
    <main
      id="main-content"
      ref={regionRef}
      tabIndex={-1}
      className={className}
      onChangeCapture={(event) => {
        if ((event.target as HTMLElement).closest('[data-unsaved-form]')) edits.dirty();
      }}
    >
      {children}
    </main>
  );
}

// Carcasa común de WEBGIS BAGUA. En escritorio el mapa queda fijo detrás de todo y cada sección
// se abre como panel flotante encima (el mapa nunca se mueve ni se achica); una barra lateral
// con colores lleva de una sección a otra y retoma la página que se dejó en cada una. En el
// celular cada sección ocupa la pantalla y se cambia con la barra inferior.
export function ProductShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const outlet = useOutlet();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const isIndex = !!useMatch({ path: '/bagua-master', end: true });
  const section = sectionFor(location.pathname);
  const subtitle = pageTitle(location.pathname);
  const memory = useSectionMemory();
  const session = useSession();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  // Panel plegado: vale para la sección donde se plegó; al cambiar de sección se vuelve a abrir.
  const [foldedIn, setFoldedIn] = useState<string | null>(null);
  const minimized = foldedIn === section.id;
  const [shortcuts, setShortcuts] = useState(false);
  const workspace = useRef<HTMLElement>(null);
  const panelOpen = desktop && !isIndex && !minimized;
  const closeTo = memory.explorar ?? '/bagua-master';
  const fold = useCallback(
    (value: boolean) => setFoldedIn(value ? section.id : null),
    [section.id],
  );

  useEffect(() => {
    const name = subtitle ?? section.label;
    document.title = `${name} · WEBGIS BAGUA`;
  }, [section.label, subtitle]);
  useEffect(() => {
    document.documentElement.dataset.theme = storedTheme();
  }, []);
  // Sin panel abierto, nada a la izquierda tapa el mapa.
  useLayoutEffect(() => {
    if (panelOpen) return;
    workspace.current?.style.setProperty('--pr-panel-inset', '0px');
    setWorkInset('left', 0);
  }, [panelOpen]);

  // Atajos: 1–6 secciones, Esc cierra el panel, M lo pliega, ? muestra la lista.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (typingInto(event.target) || overlayOpen()) return;
      const target = AVAILABLE.find((s) => s.key === event.key);
      if (target) {
        event.preventDefault();
        navigate(target.id === section.id ? target.to : (memory[target.id] ?? target.to));
        return;
      }
      if (event.key === '?') {
        event.preventDefault();
        setShortcuts(true);
        return;
      }
      if (!desktop || isIndex) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        navigate(closeTo);
      } else if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        fold(!minimized);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, section.id, memory, desktop, isIndex, closeTo, minimized, fold]);

  const context = useMemo<WorkspaceValue>(
    () => ({ persistent: desktop, map, setMap, panelOpen }),
    [desktop, map, panelOpen],
  );
  const closeShortcuts = useCallback(() => setShortcuts(false), []);

  return (
    <MotionConfig reducedMotion="user">
      <WorkspaceContext.Provider value={context}>
        <div className={`pr-shell${desktop ? ' is-desktop' : ''}`}>
          <a href="#main-content" className="skip-link">
            Saltar al contenido
          </a>
          <header className="pr-header">
            <Link to="/bagua-master" className="pr-brand" aria-label="WEBGIS BAGUA, ir a Explorar">
              <span className="pr-brand-mark" aria-hidden="true">
                <MapPinned size={16} />
              </span>
              <span>
                <strong>WEBGIS BAGUA</strong>
                <small>Municipalidad Provincial de Bagua</small>
              </span>
            </Link>
            <UniversalSearch />
            <UserMenu />
          </header>
          {desktop ? (
            <div className="pr-body">
              <Rail
                memory={memory}
                isAdmin={session.data?.rol === 'administrador'}
                onShortcuts={() => setShortcuts(true)}
              />
              <WorkspaceEdits>
                <MainRegion className="pr-main pr-workspace" regionRef={workspace}>
                  <Suspense fallback={<p className="pr-map-loading">Cargando el mapa…</p>}>
                    <PersistentMap />
                  </Suspense>
                  <AnimatePresence>
                    {!isIndex && (
                      <WorkPanel
                        key="panel"
                        section={section}
                        subtitle={subtitle}
                        contentKey={location.pathname}
                        minimized={minimized}
                        onMinimize={fold}
                        closeTo={closeTo}
                      >
                        {outlet}
                      </WorkPanel>
                    )}
                  </AnimatePresence>
                </MainRegion>
              </WorkspaceEdits>
            </div>
          ) : (
            <WorkspaceEdits>
              <MainRegion className={`pr-main${isIndex ? ' is-map' : ''}`}>
                <motion.div
                  key={location.pathname}
                  className="pr-route"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
                >
                  {outlet}
                </motion.div>
              </MainRegion>
            </WorkspaceEdits>
          )}
          <nav
            className="pr-tabbar"
            aria-label="Espacios de trabajo (móvil)"
            style={{ gridTemplateColumns: `repeat(${AVAILABLE.length}, minmax(0, 1fr))` }}
          >
            {AVAILABLE.map(({ id, to, label, icon: Icon }) => (
              <NavLink
                key={id}
                to={id === section.id ? to : (memory[id] ?? to)}
                end={id === 'explorar'}
                className={id === section.id ? 'is-active' : undefined}
                aria-current={id === section.id ? 'page' : undefined}
                style={{ '--accent': `var(--accent-${id})` } as CSSProperties}
              >
                <Icon size={19} aria-hidden="true" />
                {label}
              </NavLink>
            ))}
          </nav>
          <ShortcutsHelp open={shortcuts} onClose={closeShortcuts} />
        </div>
      </WorkspaceContext.Provider>
    </MotionConfig>
  );
}

export { ProductShell as Component };
