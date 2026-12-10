import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  BarChart3,
  ClipboardList,
  FolderOpen,
  KeyRound,
  LogOut,
  Map,
  MapPinned,
  Settings2,
} from 'lucide-react';
import { usesCloudflareSession } from '@/config/env';
import { management, ROLE_LABEL, type User } from '@/features/gestion/api';
import { WorkspaceEdits } from '@/features/gestion/workspace-edits';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import { UniversalSearch } from './search';
import { SessionGate } from './session';
import { useEnvironment } from './use-session';
import './product.css';
import './mvp.css';

const base = '/bagua-master';
const spaces = [
  { path: 'servicios', name: 'Servicios', Icon: ClipboardList },
  { path: 'padron', name: 'Padrón', Icon: FolderOpen },
  { path: 'mapa', name: 'Mapa', Icon: Map },
  { path: 'resultados', name: 'Resultados', Icon: BarChart3 },
];

function AccountMenu({ user }: { user: User }) {
  const client = useQueryClient();
  const environment = useEnvironment(true);
  const [error, setError] = useState('');
  async function logout() {
    try {
      await management('/salir', 'POST', {});
      await client.cancelQueries();
      client.clear();
      window.location.assign(usesCloudflareSession ? '/ingresar' : base);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cerrar la sesión.');
    }
  }
  return (
    <div className="pr-header-end">
      {environment.data?.fixturesPermitidos && (
        <span className="pr-env-badge">
          <span className="pr-dot" />
          <span className="pr-env-text">Datos de prueba</span>
        </span>
      )}
      <Menu.Root>
        <Menu.Trigger className="pr-user" aria-label={`Cuenta de ${user.usuario}`}>
          <span className="pr-avatar" aria-hidden="true">
            {user.usuario[0]?.toUpperCase()}
          </span>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className="pr-menu" align="end" sideOffset={8}>
            <div className="pr-menu-label">
              <strong>{user.nombre}</strong>
              {ROLE_LABEL[user.rol]}
            </div>
            <Menu.Separator className="pr-menu-sep" />
            {user.rol === 'administrador' && (
              <Menu.Item asChild className="pr-menu-item">
                <Link to={`${base}/administracion`}>
                  <Settings2 size={16} /> Administración
                </Link>
              </Menu.Item>
            )}
            {!usesCloudflareSession && !environment.data?.accesoLibre && (
              <Menu.Item asChild className="pr-menu-item">
                <Link to={`${base}/cuenta`}>
                  <KeyRound size={16} /> Cambiar mi contraseña
                </Link>
              </Menu.Item>
            )}
            {!environment.data?.accesoLibre && (
              <Menu.Item className="pr-menu-item" onSelect={() => void logout()}>
                <LogOut size={16} /> Salir
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {error && (
        <p role="alert" className="mvp-account-error">
          {error}
        </p>
      )}
    </div>
  );
}

function Workspace({ user }: { user: User }) {
  const { pathname, search } = useLocation();
  const edits = useWorkspaceEdits();
  const field = user.rol === 'operario';
  const home = `${base}/${field ? 'campo' : 'servicios'}`;
  const map = pathname === `${base}/mapa`;
  const fieldRoute = pathname === `${base}/campo` || pathname.startsWith(`${base}/q/`);
  useEffect(() => {
    const space = spaces.find(({ path }) => pathname.startsWith(`${base}/${path}`));
    document.title = `${space?.name ?? (fieldRoute ? 'Mi jornada' : 'Cuenta')} · WEBGIS BAGUA`;
  }, [pathname, fieldRoute]);

  if (pathname.replace(/\/$/, '') === base)
    return <Navigate to={search && !field ? `${base}/mapa${search}` : home} replace />;
  if (field && !fieldRoute && pathname !== `${base}/cuenta`) return <Navigate to={home} replace />;
  if (user.rol !== 'administrador' && pathname === `${base}/administracion`)
    return <Navigate to={home} replace />;
  if (user.rol === 'consulta' && pathname.startsWith(`${base}/campo`))
    return <Navigate to={home} replace />;

  return (
    <div className="pr-shell mvp-shell">
      <a href="#main-content" className="skip-link">
        Saltar al contenido
      </a>
      <header className="pr-header">
        <Link to={home} className="pr-brand" style={{ gridArea: 'brand' }}>
          <span className="pr-brand-mark" aria-hidden="true">
            <MapPinned size={17} />
          </span>
          <span>
            <strong>WEBGIS BAGUA</strong>
            <small>Gestión Ambiental</small>
          </span>
        </Link>
        {!field && (
          <div className="mvp-search">
            <UniversalSearch />
          </div>
        )}
        <AccountMenu user={user} />
      </header>
      {!field && (
        <nav className="mvp-nav" aria-label="Espacios de trabajo">
          {spaces.map(({ path, name, Icon }) => (
            <NavLink key={path} to={`${base}/${path}`}>
              <Icon size={17} aria-hidden="true" />
              {name}
            </NavLink>
          ))}
        </nav>
      )}
      <main
        id="main-content"
        tabIndex={-1}
        className={`pr-main${map ? ' is-map' : ''}`}
        onChangeCapture={(event) => {
          if ((event.target as HTMLElement).closest('[data-unsaved-form]')) edits.dirty();
        }}
      >
        <Outlet />
      </main>
    </div>
  );
}

export function ProductShell() {
  return (
    <SessionGate>
      {(user) => (
        <WorkspaceEdits key={user.id}>
          <Workspace user={user} />
        </WorkspaceEdits>
      )}
    </SessionGate>
  );
}

export { ProductShell as Component };
