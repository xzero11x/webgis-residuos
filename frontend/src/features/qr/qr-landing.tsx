import { Navigate, useParams } from 'react-router-dom';
import { useSession } from '@/features/product/use-session';
import { isValidCode, normalizeCode } from './codigo-qr';
import './qr.css';

export function QrLandingPage() {
  const { codigo = '' } = useParams();
  const code = normalizeCode(codigo);
  const session = useSession();
  if (!isValidCode(code))
    return (
      <p className="pr-container" role="alert">
        Código QR inválido. Revisa la etiqueta.
      </p>
    );
  if (session.data?.rol === 'consulta') return <Navigate to="/bagua-master/mapa" replace />;
  return <Navigate to={`/bagua-master/campo?qr=${code}&via=qr`} replace />;
}

export { QrLandingPage as Component };
