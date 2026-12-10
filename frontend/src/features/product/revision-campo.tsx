import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { management } from '@/features/gestion/api';
import { Sheet } from './sheet';

const topics = {
  persona: 'Cambio de ocupante',
  direccion: 'Dirección',
  ubicacion: 'Ubicación en el mapa',
};
type Topic = keyof typeof topics;
type Finding = {
  id: string;
  tema: Topic;
  detalle: string;
  responsable: string;
  fecha: string;
  direccion: string;
  codigo: string;
  predioId: string;
};

export function ProponerRevision({
  participant,
  onClose,
}: {
  participant: { participacionId: string; direccion: string } | null;
  onClose: () => void;
}) {
  const save = useMutation({
    mutationFn: (form: FormData) =>
      management('/campo/revisiones', 'POST', {
        participacionId: participant?.participacionId,
        tema: form.get('tema'),
        detalle: form.get('detalle'),
      }),
  });
  function close() {
    save.reset();
    onClose();
  }
  return (
    <Sheet
      open={!!participant}
      title="Solicitar revisión"
      description="Envía un cambio de padrón a oficina."
      onClose={close}
    >
      <p>{participant?.direccion}</p>
      {save.isSuccess ? (
        <div className="gm-form">
          <p role="status">Enviada a revisión de oficina.</p>
          <Button onClick={close}>Listo</Button>
        </div>
      ) : (
        <form
          className="gm-form"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(new FormData(event.currentTarget));
          }}
        >
          <label>
            Dato a revisar
            <select className="pr-field" name="tema">
              {Object.entries(topics).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Qué debe comprobar la oficina
            <textarea
              className="pr-field"
              name="detalle"
              required
              minLength={5}
              maxLength={400}
              rows={4}
              placeholder="Describe el cambio sin incluir DNI."
            />
          </label>
          {save.isError && (
            <p className="pr-error" role="alert">
              {save.error.message}
            </p>
          )}
          <Button type="submit" disabled={save.isPending}>
            Enviar revisión
          </Button>
        </form>
      )}
    </Sheet>
  );
}

export function RevisionesPendientes() {
  const [current, setCurrent] = useState<string | null>(null);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['gestion', 'revisiones-campo'],
    queryFn: ({ signal }) =>
      management<{ items: Finding[] }>('/campo/revisiones', 'GET', undefined, signal),
  });
  const resolve = useMutation({
    mutationFn: ({ id, resolucion }: { id: string; resolucion: string }) =>
      management(`/campo/revisiones/${id}/resolver`, 'POST', { resolucion }),
    onSuccess: () => {
      setCurrent(null);
      void client.invalidateQueries({ queryKey: ['gestion'] });
    },
  });
  function submit(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    resolve.mutate({
      id,
      resolucion: String(new FormData(e.currentTarget).get('resolucion') ?? ''),
    });
  }
  if (query.isPending) return <p role="status">Cargando revisiones de campo…</p>;
  if (query.isError) return <p role="alert">No se pudieron consultar las revisiones.</p>;
  if (!query.data.items.length) return <p className="mvp-empty">Sin revisiones pendientes.</p>;
  return (
    <ul className="gm-records">
      {query.data.items.map((item) => (
        <li key={item.id}>
          <strong>{topics[item.tema]}</strong>
          <Link to={`/bagua-master/padron/predio/${item.predioId}`}>
            {item.direccion} · {item.codigo}
          </Link>
          <span>{item.detalle}</span>
          <small>
            {item.responsable} ·{' '}
            {new Date(item.fecha).toLocaleDateString('es-PE', { timeZone: 'America/Lima' })}
          </small>
          {current === item.id ? (
            <form className="gm-form" onSubmit={(e) => submit(e, item.id)}>
              <label>
                Resolución
                <input
                  className="pr-field"
                  name="resolucion"
                  required
                  minLength={5}
                  maxLength={400}
                />
              </label>
              <Button type="submit" disabled={resolve.isPending}>
                Marcar como revisada
              </Button>
              {resolve.isError && <span role="alert">{resolve.error.message}</span>}
            </form>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                resolve.reset();
                setCurrent(item.id);
              }}
            >
              Resolver
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
