import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { management } from '@/features/gestion/api';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import type { Kind } from './delivery-form';

export function ParticipantForm({
  id,
  kind,
  zone,
  residents,
  household,
  onSaved,
}: {
  id: string;
  kind: Kind;
  zone: string | null;
  residents: number | null;
  household: boolean;
  onSaved: () => void;
}) {
  const [area, setArea] = useState(zone ?? '');
  const [count, setCount] = useState(residents?.toString() ?? '');
  const client = useQueryClient();
  const edits = useWorkspaceEdits();
  const change = useMutation({
    mutationFn: () =>
      management(`/participantes/${id}`, 'PUT', {
        servicio: kind,
        antes: { zona: zone, habitantes: residents },
        cambios: { zona: area.trim() || null, habitantes: count ? Number(count) : null },
      }),
    onSuccess: async () => {
      edits.saved();
      await client.invalidateQueries({ queryKey: ['gestion'] });
      onSaved();
    },
  });
  return (
    <form
      className="mvp-visit-form"
      data-unsaved-form
      onSubmit={(event) => {
        event.preventDefault();
        change.mutate();
      }}
    >
      <label>
        Sector del programa
        <input
          className="pr-field"
          value={area}
          maxLength={120}
          onChange={(event) => setArea(event.target.value)}
        />
      </label>
      {household && (
        <label>
          Habitantes
          <input
            className="pr-field"
            type="number"
            min={1}
            max={60}
            step={1}
            value={count}
            onChange={(event) => setCount(event.target.value)}
          />
        </label>
      )}
      <Button
        type="submit"
        disabled={
          change.isPending ||
          (area.trim() === (zone ?? '') && count === (residents?.toString() ?? ''))
        }
      >
        {change.isPending ? 'Guardando…' : 'Guardar inscripción'}
      </Button>
      {change.isError && <p role="alert">{change.error.message}</p>}
    </form>
  );
}
