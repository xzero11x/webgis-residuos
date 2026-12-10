import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { management, showDay } from '@/features/gestion/api';
import { territoryHref } from '@/features/product/territory-links';
export function UnitReference({
  predio,
  id,
  personHref,
}: {
  predio: string;
  id: string;
  personHref?: (id: string) => string;
}) {
  const [params] = useSearchParams();
  const units = useQuery({
    queryKey: ['gestion', 'unidades', predio],
    queryFn: () =>
      management<{
        items: { id: string; codigo: string; nombre: string; tipo: string; activa: boolean }[];
      }>(`/predios/${predio}/unidades`),
    retry: false,
  });
  const relations = useQuery({
    queryKey: ['gestion', 'unidad-relaciones', id],
    queryFn: () =>
      management<{
        items: {
          id: string;
          tipo: string;
          desde: string;
          hasta: string | null;
          persona?: string;
          persona_id?: string;
          servicio?: string;
          servicio_id?: string;
          estado: string | null;
        }[];
        personasPermitidas: boolean;
      }>(`/predios/${predio}/unidades/${id}/relaciones`),
    retry: false,
  });
  const unit = units.data?.items.find((u) => u.id === id);
  return (
    <section className="pr-page" aria-label="Ficha contextual de la unidad">
      <div className="pr-container">
        {units.isPending || relations.isPending ? (
          <p role="status">Consultando unidad…</p>
        ) : units.isError || relations.isError ? (
          <>
            <p role="alert">No se pudo cargar esta unidad.</p>
            <Button
              onClick={() => {
                void units.refetch();
                void relations.refetch();
              }}
            >
              Reintentar unidad
            </Button>
          </>
        ) : !unit ? (
          <p>No se encontró la unidad en este predio.</p>
        ) : (
          <>
            <header className="pr-page-head">
              <div>
                <h2>{unit.nombre}</h2>
                <p>
                  {unit.codigo} · {unit.tipo} · {unit.activa ? 'Activa' : 'Inactiva'}
                </p>
              </div>
            </header>
            <h3>Personas vinculadas</h3>
            {!relations.data.personasPermitidas ? (
              <p>Tu perfil no consulta identidades personales.</p>
            ) : (
              <ul className="pr-list">
                {relations.data.items
                  .filter((r) => r.persona_id)
                  .map((r) => (
                    <li key={r.id}>
                      <Link
                        to={
                          personHref?.(r.persona_id!) ??
                          territoryHref({ persona: r.persona_id! }, params)
                        }
                      >
                        {r.persona}
                      </Link>
                      <p>
                        {r.tipo} · {showDay(r.desde)}
                        {r.hasta ? ` hasta ${showDay(r.hasta)}` : ''}
                      </p>
                    </li>
                  ))}
              </ul>
            )}
            <h3>Servicios de esta unidad</h3>
            <ul className="pr-list">
              {relations.data.items
                .filter((r) => r.servicio)
                .map((r) => (
                  <li key={r.id}>
                    <strong>{r.servicio}</strong>
                    <p>
                      {r.estado} · desde {showDay(r.desde)}
                    </p>
                  </li>
                ))}
            </ul>
            {!relations.data.items.length && <p>Sin relaciones registradas para esta unidad.</p>}
          </>
        )}
      </div>
    </section>
  );
}
