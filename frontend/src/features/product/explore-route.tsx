import { BaguaMasterPage } from '@/features/bagua-master/bagua-master-page';
import { useWorkspace } from './workspace/workspace-context';

// Inicio (/bagua-master). En escritorio el mapa ya está fijo detrás de todo y aquí no hay nada
// que agregar: Explorar es el mapa sin panel encima. En el celular el mapa es una página más.
export function ExploreRoute() {
  const { persistent } = useWorkspace();
  return persistent ? null : <BaguaMasterPage />;
}
