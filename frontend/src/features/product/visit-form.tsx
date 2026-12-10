import { useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { management } from '@/features/gestion/api';
import { limaToday } from '@/features/operacion/tipos';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import { DeliveryForm, type Kind } from './delivery-form';
import { VISIT_OUTCOME } from './visit-outcomes';

type Outcome = keyof typeof VISIT_OUTCOME;
type Delivery = { material: string; cantidad: number | null };

export function VisitForm({
  participationId,
  kind,
  from,
  until,
  onSaved,
}: {
  participationId: string;
  kind: Kind;
  from: string;
  until: string | null;
  onSaved: () => void;
}) {
  const today = limaToday();
  const maxDate = until && until < today ? until : today;
  const [date, setDate] = useState(maxDate);
  const [outcome, setOutcome] = useState<Outcome | ''>('');
  const group = useId();
  const [notes, setNotes] = useState('');
  const client = useQueryClient();
  const edits = useWorkspaceEdits();
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const visit = useMutation({
    mutationFn: (entregas: Delivery[]) => {
      const body = {
        participacionId: participationId,
        fecha: date,
        resultado: outcome,
        observaciones: notes,
        entregas,
      };
      const payload = JSON.stringify(body);
      if (attempt.current?.payload !== payload)
        attempt.current = { payload, key: crypto.randomUUID() };
      return management('/visitas', 'POST', {
        ...body,
        clave: attempt.current.key,
        origen: 'lista',
      });
    },
    onSuccess: async () => {
      edits.saved();
      await client.invalidateQueries({ queryKey: ['gestion'] });
      onSaved();
    },
  });
  const ready = Boolean(outcome && date >= from && date <= maxDate && !visit.isPending);
  return (
    <div className="mvp-visit-form" data-unsaved-form>
      <div className="mvp-actions">
        <label>
          Fecha de visita
          <input
            className="pr-field"
            type="date"
            min={from}
            max={maxDate}
            value={date}
            required
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      </div>
      <fieldset className="mvp-visit-outcomes">
        <legend>¿Qué ocurrió en la visita?</legend>
        {(Object.keys(VISIT_OUTCOME) as Outcome[]).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name={group}
              value={value}
              checked={outcome === value}
              onChange={() => setOutcome(value)}
            />
            {VISIT_OUTCOME[value]}
          </label>
        ))}
      </fieldset>
      <label>
        Observación (opcional)
        <textarea
          className="pr-field"
          value={notes}
          maxLength={500}
          onChange={(event) => setNotes(event.target.value)}
        />
      </label>
      {outcome === 'entrego' ? (
        <DeliveryForm
          kind={kind}
          weigh={false}
          requireMaterials
          saveLabel="Guardar visita"
          saving={visit.isPending}
          disabled={!ready}
          onSave={(items) => ready && visit.mutate(items)}
        />
      ) : (
        <Button type="button" disabled={!ready} onClick={() => visit.mutate([])}>
          {visit.isPending ? 'Guardando…' : 'Guardar visita'}
        </Button>
      )}
      {visit.isError && <p role="alert">{visit.error.message}</p>}
    </div>
  );
}
