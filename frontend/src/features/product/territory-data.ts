import { queryOptions } from '@tanstack/react-query';
import { management, type Detail } from '@/features/gestion/api';

interface PersonDossier {
  persona: {
    id: string;
    codigo: string;
    nombre: string;
    tipo: string;
    fuente: string;
    sintetica: boolean;
    documento: string | null;
  };
  vinculos: {
    id: string;
    tipo: string;
    desde: string;
    hasta: string | null;
    evidencia: string;
    predio_id: string;
    codigo: string;
    direccion: string;
    sector: string | null;
    estado_ubicacion: string;
    archivado: boolean;
    ubicacion: { coordinates: [number, number] } | null;
  }[];
  unidades: {
    id: string;
    tipo: string;
    desde: string;
    hasta: string | null;
    unidad_id: string;
    unidad_codigo: string;
    unidad_nombre: string;
    unidad_activa: boolean;
    predio_id: string;
    codigo: string;
    direccion: string;
    archivado: boolean;
    ubicacion: { coordinates: [number, number] } | null;
  }[];
  masUnidades: boolean;
}

export const predioQuery = (id: string) =>
  queryOptions({
    queryKey: ['gestion', 'predio', id],
    queryFn: ({ signal }) => management<Detail>(`/predios/${id}`, 'GET', undefined, signal),
    enabled: Boolean(id),
    retry: false,
  });

export const personQuery = (id: string) =>
  queryOptions({
    queryKey: ['gestion', 'persona-vinculos', id],
    queryFn: ({ signal }) =>
      management<PersonDossier>(`/personas/${id}/predios`, 'GET', undefined, signal),
    enabled: Boolean(id),
    retry: false,
  });
