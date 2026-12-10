import { Link, useSearchParams } from 'react-router-dom';
import { MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UnitReference } from '@/features/bagua-master/components/unit-reference';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import { PredioRecord } from './expediente-predio';
import { PersonRecord } from './expediente-persona';
import { Sheet } from './sheet';
import { useSession } from './use-session';
import { recordSheetHref, territoryHref } from './territory-links';
import type { Kind } from './delivery-form';

export function RecordSheet({ program }: { program?: Kind }) {
  const [params, setParams] = useSearchParams();
  const { data: user } = useSession();
  const edits = useWorkspaceEdits();
  const root = params.get('ficha_predio');
  const person = user?.rol !== 'consulta' ? params.get('ficha_persona') : null;
  const unit = params.get('unidad');
  if (!root || !user) return null;
  function selectPerson(id: string) {
    const next = new URLSearchParams(params);
    next.set('ficha_persona', id);
    next.delete('unidad');
    return `?${next}`;
  }
  return (
    <Sheet
      open
      wide
      title={person ? 'Persona vinculada' : 'Predio'}
      description="Ficha del registro seleccionado"
      onClose={() =>
        edits.run(() =>
          setParams(
            (previous) => {
              const next = new URLSearchParams(previous);
              ['ficha_predio', 'ficha_persona', 'unidad'].forEach((key) => next.delete(key));
              return next;
            },
            { replace: true },
          ),
        )
      }
    >
      <div className="tr-record-sheet">
        <div className="mvp-actions">
          {(person || unit) && (
            <Button asChild variant="ghost" size="sm">
              <Link to={recordSheetHref(params, root)}>Volver al predio</Link>
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <Link
              to={territoryHref(
                person ? { persona: person } : { predio: root, unidad: unit ?? '' },
              )}
            >
              <MapPin size={15} /> Ver ubicación
            </Link>
          </Button>
        </div>
        {person ? (
          <PersonRecord
            key={person}
            id={person}
            predioHref={(id, unitId) => {
              const query = new URLSearchParams(recordSheetHref(params, id).slice(1));
              if (unitId) query.set('unidad', unitId);
              return `?${query}`;
            }}
          />
        ) : unit ? (
          <UnitReference predio={root} id={unit} personHref={selectPerson} />
        ) : (
          <PredioRecord
            key={root}
            id={root}
            user={user}
            personHref={selectPerson}
            program={program}
            unitHref={(id) => {
              const next = new URLSearchParams(params);
              next.set('unidad', id);
              return `?${next}`;
            }}
          />
        )}
      </div>
    </Sheet>
  );
}
