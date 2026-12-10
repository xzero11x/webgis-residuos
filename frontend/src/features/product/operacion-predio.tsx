import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { management, showDay } from '@/features/gestion/api';
import { ServiceSchedule } from '@/features/bagua-master/components/service-schedule';
import type { ServiceAtPoint } from '@/features/bagua-master/types';
import { limaToday } from '@/features/operacion/tipos';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import { Sheet } from './sheet';
import { VisitForm } from './visit-form';
import { VISIT_OUTCOME } from './visit-outcomes';
import type { Kind } from './delivery-form';
import { ParticipantForm } from './participant-form';

// Servicio y participación de un predio: cuándo pasa cada recolección por su ubicación y cómo
// participa en los programas selectivos (padrón, tasa de entrega, kilos e historial de visitas).

interface Visit {
  id: string;
  fecha: string;
  resultado: 'entrego' | 'no_entrego' | 'ausente';
  observaciones: string;
  kg: number;
  materiales: string[];
}
interface Participation {
  id: string;
  servicio: string;
  servicioCodigo: string;
  desde: string;
  hasta: string | null;
  tipoGenerador: 'domiciliario' | 'no_domiciliario' | null;
  habitantes: number | null;
  establecimiento: string | null;
  tipoEstablecimiento: string | null;
  codigoPadron: string | null;
  zona: string | null;
  representante: string | null;
  visitas: number;
  entregas: number;
  ultimaVisita: string | null;
  kg: number;
  recientes: Visit[];
}

const programKind = (code: string): Kind | null =>
  code === 'SIM-ORGANICOS' ? 'organicos' : code === 'SIM-RECICLABLES' ? 'reciclables' : null;

export function OperacionPredio({
  predioId,
  editable,
  program,
}: {
  predioId: string;
  editable: boolean;
  program?: Kind;
}) {
  const [visit, setVisit] = useState<Participation | null>(null);
  const [participant, setParticipant] = useState<Participation | null>(null);
  const [notice, setNotice] = useState('');
  const edits = useWorkspaceEdits();
  const query = useQuery({
    queryKey: ['gestion', 'operacion', predioId],
    queryFn: ({ signal }) =>
      management<{ horarios: ServiceAtPoint[]; participaciones: Participation[] }>(
        `/predios/${predioId}/operacion`,
        'GET',
        undefined,
        signal,
      ),
    retry: false,
  });
  if (query.isError)
    return (
      <p role="alert">
        No se pudo cargar la operación del predio.{' '}
        <button className="pr-link-button" onClick={() => void query.refetch()}>
          Reintentar
        </button>
      </p>
    );
  const data = query.data;
  const today = limaToday();
  const selectedKind = visit ? programKind(visit.servicioCodigo) : null;
  const editKind = participant ? programKind(participant.servicioCodigo) : null;
  const participations = data?.participaciones.filter(
    (p) => !program || programKind(p.servicioCodigo) === program,
  );
  return (
    <div className="pr-operacion" data-testid="pr-operacion">
      {notice && (
        <p role="status" className="pr-notice is-info">
          {notice}
        </p>
      )}
      {!program && <ServiceSchedule services={data?.horarios} loading={query.isPending} grouped />}
      {program && query.isPending && <p role="status">Cargando participación…</p>}
      {program && participations?.length === 0 && (
        <p>Este predio no tiene una inscripción en el programa.</p>
      )}
      {!!participations?.length && (
        <section className="pr-record-programs" aria-label="Inscripciones y visitas">
          {!program && <h2>Inscripciones y visitas</h2>}
          {participations.map((p) => {
            const recent = p.recientes.slice(0, 5);
            const active = p.desde <= today && (!p.hasta || p.hasta >= today);
            const kind = programKind(p.servicioCodigo);
            return (
              <div
                key={p.id}
                className="pr-card pr-card-pad pr-participa"
                data-testid="pr-participacion"
              >
                <div className="pr-participa-head">
                  <div>
                    <h3 className="pr-mini-title">{p.servicio}</h3>
                    {program && (
                      <p className="pr-participa-meta">
                        {p.codigoPadron && <span className="pr-mono">{p.codigoPadron}</span>}
                        {p.tipoGenerador === 'no_domiciliario'
                          ? ` · ${p.establecimiento ?? 'Generador no domiciliario'} (${p.tipoEstablecimiento ?? 'no domiciliario'})`
                          : ` · Vivienda${p.habitantes ? ` · ${p.habitantes} habitantes` : ''}`}
                        {p.representante ? ` · Representante: ${p.representante}` : ''}
                      </p>
                    )}
                    {program && (
                      <p className="pr-participa-meta">
                        Inscripción desde {showDay(p.desde)}
                        {p.hasta ? ` hasta ${showDay(p.hasta)}` : ''}
                        {p.zona ? ` · ${p.zona}` : ''}
                      </p>
                    )}
                  </div>
                  <span className={`pr-chip${active ? ' is-violet' : ''}`}>
                    {active ? 'Vigente' : p.desde > today ? 'Programada' : 'Cerrada'}
                  </span>
                </div>
                <div className="mvp-actions">
                  <strong>
                    {p.visitas
                      ? `${p.entregas} de ${p.visitas} visitas con entrega`
                      : 'Sin visitas registradas'}
                  </strong>
                  {p.kg > 0 && (
                    <span className="pr-muted">
                      {p.kg.toLocaleString('es-PE', { maximumFractionDigits: 1 })} kg medidos en
                      visitas
                    </span>
                  )}
                  {editable && kind && p.desde <= today && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setNotice('');
                        setVisit(p);
                      }}
                    >
                      Registrar visita
                    </Button>
                  )}
                  {editable && kind && active && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setNotice('');
                        setParticipant(p);
                      }}
                    >
                      Editar inscripción
                    </Button>
                  )}
                </div>
                {recent.length > 0 && (
                  <ul className="tr-visit-log" aria-label="Últimas visitas">
                    {recent.map((v) => (
                      <li key={v.id}>
                        <time dateTime={v.fecha}>{showDay(v.fecha)}</time>
                        <span>
                          <i aria-hidden="true" className={`pr-visita is-${v.resultado}`} />{' '}
                          {VISIT_OUTCOME[v.resultado]}
                        </span>
                        {(v.materiales?.length > 0 || v.observaciones) && (
                          <small>
                            {[v.materiales?.join(', '), v.observaciones]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
      )}
      <Sheet
        open={Boolean(visit)}
        title={`Registrar visita${visit ? ` · ${visit.servicio}` : ''}`}
        description="Registra la fecha y el resultado de la visita a este predio."
        onClose={() => edits.run(() => setVisit(null))}
      >
        {visit && selectedKind && (
          <VisitForm
            participationId={visit.id}
            kind={selectedKind}
            from={visit.desde}
            until={visit.hasta}
            onSaved={() => {
              setVisit(null);
              setNotice('Visita guardada.');
            }}
          />
        )}
      </Sheet>
      <Sheet
        open={Boolean(participant)}
        title="Editar inscripción"
        description="Actualiza el sector del programa y el número de habitantes de la vivienda."
        onClose={() => edits.run(() => setParticipant(null))}
      >
        {participant && editKind && (
          <ParticipantForm
            id={participant.id}
            kind={editKind}
            zone={participant.zona}
            residents={participant.habitantes}
            household={participant.tipoGenerador === 'domiciliario'}
            onSaved={() => {
              setParticipant(null);
              setNotice('Inscripción actualizada.');
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
