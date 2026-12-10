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
  const next = pathname.replace('/expedientes', '/padron').replace('/operacion', '/servicios');
  return <Navigate to={`${next}${search}`} replace />;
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
              path: 'mapa',
              lazy: space(() => import('@/features/product/explore-route'), 'ExploreRoute'),
            },
            {
              path: 'padron',
              lazy: space(() => import('@/features/product/expedientes'), 'ExpedientesPage'),
            },
            {
              path: 'padron/predio/:id',
              lazy: space(
                () => import('@/features/product/expediente-predio'),
                'ExpedientePredioPage',
              ),
            },
            {
              path: 'padron/persona/:id',
              lazy: space(
                () => import('@/features/product/expediente-persona'),
                'ExpedientePersonaPage',
              ),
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
