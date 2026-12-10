import { createBrowserRouter, Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { AppLayout } from '@/components/layout/app-layout';
import { env } from '@/config/env';
import { SystemPage } from '@/pages/system-page';
import { NotFoundPage } from '@/pages/not-found-page';

const space =
  (load: () => Promise<Record<string, React.ComponentType>>, name: string) => async () => ({
    Component: (await load())[name]!,
  });

// eslint-disable-next-line react-refresh/only-export-components -- redirect used only by this route table
function PreviousAddress() {
  const { pathname, search } = useLocation();
  if (pathname.endsWith('/operacion'))
    return <Navigate to={`/bagua-master/servicios${search}`} replace />;
  const query = new URLSearchParams(search);
  const [, kind, id] = pathname.split('/').filter(Boolean).slice(1);
  if (id && (kind === 'predio' || kind === 'persona')) query.set(kind, decodeURIComponent(id));
  if (
    pathname.endsWith('/mapa') &&
    !query.get('predio') &&
    !query.get('persona') &&
    !query.get('ruta')
  )
    query.set('composicion', 'mapa');
  return <Navigate to={`/bagua-master/territorio?${query}`} replace />;
}

const bagua = '/bagua-master';
const routes: RouteObject[] =
  env.VITE_BAGUA_MASTER_ENABLED === 'true'
    ? [
        {
          path: bagua,
          lazy: () => import('@/features/product/shell'),
          hydrateFallbackElement: <p role="status">Cargando WEBGIS BAGUA…</p>,
          errorElement: (
            <div role="alert" className="p-8 text-sm">
              Este espacio no se pudo abrir. <a href={bagua}>Volver a WEBGIS BAGUA</a>
            </div>
          ),
          children: [
            { index: true, element: null },
            {
              path: 'territorio',
              lazy: space(() => import('@/features/product/territory'), 'Territory'),
            },
            {
              path: 'servicios/*',
              lazy: space(() => import('@/features/product/servicios'), 'ServiciosMvp'),
            },
            {
              path: 'resultados',
              lazy: space(() => import('@/features/product/spaces'), 'ResultadosPage'),
            },
            { path: 'campo', lazy: space(() => import('@/features/product/campo'), 'CampoPage') },
            {
              path: 'campo/etiquetas',
              lazy: space(() => import('@/features/qr/qr-etiquetas'), 'QrEtiquetasPage'),
            },
            {
              path: 'q/:codigo',
              lazy: space(() => import('@/features/qr/qr-landing'), 'QrLandingPage'),
            },
            {
              path: 'administracion',
              lazy: space(() => import('@/features/product/spaces'), 'AdministracionPage'),
            },
            {
              path: 'cuenta',
              lazy: space(() => import('@/features/product/spaces'), 'CuentaPage'),
            },
            { path: 'expedientes/*', element: <PreviousAddress /> },
            { path: 'padron/*', element: <PreviousAddress /> },
            { path: 'mapa', element: <PreviousAddress /> },
            { path: 'operacion', element: <PreviousAddress /> },
            { path: '*', element: <Navigate to={bagua} replace /> },
          ],
        },
      ]
    : [];

export const router = createBrowserRouter([
  ...routes,
  {
    element: <AppLayout />,
    children: [
      { path: '/', element: routes.length ? <Navigate to={bagua} replace /> : <NotFoundPage /> },
      { path: '/sistema', element: <SystemPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
