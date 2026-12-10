import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ClipboardPlus, Clock3, History, Pencil, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { usesCloudflareSession } from '@/config/env';
import { management, showDay, type Predio, type User } from '@/features/gestion/api';
import { PredioDetail } from '@/features/gestion/detail';
import { PredioArchive } from '@/features/gestion/predio-archive';
import { PredioForm } from '@/features/gestion/predio-form';
import { historyLabels } from '@/features/gestion/labels';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import { ActivityComposer } from '@/features/bagua-master/components/activity-composer';
import '@/features/gestion/gestion.css';
import { OperacionPredio } from './operacion-predio';
import { QrPredio } from '@/features/qr/qr-predio';
import { Sheet } from './sheet';
import { territoryHref } from './territory-links';
import { predioQuery } from './territory-data';
import { limaToday } from '@/features/operacion/tipos';
import type { Kind } from './delivery-form';
import './predio-record.css';

interface UnitRow {
  id: string;
  codigo: string;
  nombre: string;
  tipo: string;
  activa: boolean;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((part) => /^\p{L}/u.test(part))
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');
const period = (from: string, to: string | null) =>
  `${showDay(from)} ${to ? `– ${showDay(to)}` : '· sin fecha de cierre'}`;
const kind = (value: string) => value.replace(/_/g, ' ');

function RecordSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="pr-record-section" aria-labelledby={`${id}-titulo`}>
      <h2 id={`${id}-titulo`}>{title}</h2>
      {children}
    </section>
  );
}

type SheetKind = null | 'gestionar' | 'editar' | 'entrega' | 'datos';

export function PredioRecord({
  id,
  user,
  personHref,
  unitHref,
  program,
}: {
  id: string;
  user: User;
  personHref?: (id: string) => string;
  unitHref?: (id: string) => string;
  program?: Kind;
}) {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const edits = useWorkspaceEdits();
  const heading = useRef<HTMLHeadingElement>(null);
  const [chosenSheet, setSheet] = useState<SheetKind>(null);
  const [notice, setNotice] = useState('');
  const [showAll, setShowAll] = useState(false);
  const query = useQuery(predioQuery(id));
  const units = useQuery({
    queryKey: ['gestion', 'unidades', id],
    queryFn: ({ signal }) =>
      management<{ items: UnitRow[] }>(`/predios/${id}/unidades`, 'GET', undefined, signal),
    enabled: query.isSuccess,
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: ({
      path,
      data,
      method = 'POST',
    }: {
      path: string;
      data: unknown;
      method?: string;
    }) => management(path, method, data),
    onSuccess: async () => {
      edits.saved();
      await client.invalidateQueries({ queryKey: ['gestion'] });
      setNotice('Cambios guardados. El historial del expediente ya los refleja.');
    },
  });
  const data = query.data;
  const p = data?.predio;
  const editable = user.rol !== 'consulta' && !!p && !p.archivado;
  const unitFocus = params.get('unidad');

  useEffect(() => {
    if (p) heading.current?.focus({ preventScroll: true });
  }, [p]);
  // «?accion=entrega» abre el registro de entrega con este predio ya elegido.
  const requested = !usesCloudflareSession && params.get('accion') === 'entrega';
  const sheet: SheetKind = chosenSheet ?? (requested && editable ? 'entrega' : null);

  function closeSheet() {
    edits.run(() => {
      setSheet(null);
      mutation.reset();
      if (params.has('accion'))
        setParams(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.delete('accion');
            return next;
          },
          { replace: true },
        );
    });
  }

  const timeline = useMemo(() => {
    if (!data) return [];
    const items = [
      ...data.entregas.map((entry) => ({
        key: `e-${entry.id}`,
        when: entry.fecha.slice(0, 10),
        title: `Entrega · ${entry.material}`,
        detail: `${entry.servicio} · ${
          entry.cantidad === null ? 'sin medición' : `${entry.cantidad} ${entry.unidad}`
        }${entry.anulada ? ` · anulada: ${entry.motivo_anulacion ?? 'sin motivo'}` : ''}`,
        void: entry.anulada,
      })),
      ...data.historial.map((entry) => ({
        key: `h-${entry.id}`,
        when: entry.creado_en.slice(0, 10),
        title: historyLabels[entry.accion] ?? entry.accion.replaceAll('.', ' · '),
        detail: `Registrado por ${entry.responsable}`,
        void: false,
      })),
    ];
    return items.sort((a, b) => b.when.localeCompare(a.when));
  }, [data]);

  if (query.isPending)
    return (
      <div className="pr-page">
        <div className="pr-container" role="status" aria-label="Cargando expediente">
          <div className="pr-skeleton" style={{ height: 14, width: 220 }} />
          <div className="pr-skeleton" style={{ height: 260, marginTop: 20 }} />
          <div className="pr-skeleton" style={{ height: 120, marginTop: 20 }} />
        </div>
      </div>
    );
  if (query.isError || !data || !p) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="pr-page">
        <div className="pr-container" role="alert">
          <div className="pr-card pr-empty">
            <strong>
              {missing ? 'No se encontró este expediente' : 'No se pudo abrir el expediente'}
            </strong>
            {missing
              ? 'Puede haber sido archivado o el enlace es antiguo. Búscalo de nuevo por código o dirección.'
              : 'Revisa tu conexión e inténtalo nuevamente.'}
            <div style={{ marginTop: 10 }}>
              {!missing && (
                <Button variant="outline" onClick={() => void query.refetch()}>
                  Reintentar
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const visible = showAll ? timeline : timeline.slice(0, 8);
  const today = limaToday();
  const activeLinks = data.personas.filter(
    ({ desde, hasta }) => desde.slice(0, 10) <= today && (!hasta || hasta.slice(0, 10) >= today),
  );
  const people = [...activeLinks, ...data.personas.filter((link) => !activeLinks.includes(link))];

  return (
    <div className="pr-page pr-embed pr-predio-record">
      <div className="pr-container">
        {notice && (
          <p className="pr-notice is-info" role="status" style={{ marginBottom: 16 }}>
            {notice}
          </p>
        )}
        {p.archivado && (
          <p className="pr-notice" role="status" style={{ marginBottom: 16 }}>
            Motivo de archivo: {p.motivo_archivo ?? 'sin motivo registrado'}.
          </p>
        )}

        <header className="pr-record-header">
          <div className="pr-record-identity">
            <h1 id="dossier-title" ref={heading} tabIndex={-1}>
              {p.direccion}
            </h1>
            <p>
              Predio {p.codigo}
              {p.sector ? ` · ${p.sector}` : ''}
              {p.uso ? ` · ${p.uso}` : ''}
            </p>
            <div className="pr-chips">
              {p.sintetica && <span className="pr-chip is-violet">Registro sintético</span>}
              {p.archivado && <span className="pr-chip is-warn">Archivado</span>}
            </div>
          </div>
          <QrPredio
            predioId={p.id}
            direccion={p.direccion}
            sector={p.sector ?? null}
            editable={editable}
          />
          <div className="pr-actions">
            {editable && (
              <Button variant="outline" onClick={() => setSheet('editar')}>
                <Pencil /> Editar datos
              </Button>
            )}
            <Button variant="ghost" onClick={() => setSheet('datos')}>
              <History /> Historial y otros datos
            </Button>
          </div>
        </header>

        <div className="pr-record-details">
          <section id="personas" className="pr-record-section" aria-labelledby="personas-titulo">
            <header className="pr-record-section-head">
              <h2 id="personas-titulo">
                <Users size={18} aria-hidden="true" /> Personas vinculadas
              </h2>
              {editable && (
                <Button size="sm" variant="ghost" onClick={() => setSheet('gestionar')}>
                  {people.length ? 'Editar vínculos' : 'Vincular persona'}
                </Button>
              )}
            </header>
            {!data.personasPermitidas ? (
              <p className="pr-record-empty">Acceso restringido para tu perfil.</p>
            ) : !data.personas.length ? (
              <p className="pr-record-empty">Aún no hay personas vinculadas a este predio.</p>
            ) : (
              <ul className="pr-list">
                {people.map((link) => (
                  <li key={link.id}>
                    <span className="pr-avatar-box" aria-hidden="true">
                      {initials(link.nombre)}
                    </span>
                    <div className="pr-list-main">
                      <Link
                        className="pr-link pr-person-target"
                        to={
                          personHref?.(link.persona_id) ??
                          territoryHref({ persona: link.persona_id }, params)
                        }
                      >
                        <strong>{link.nombre}</strong>
                        <span>
                          {kind(link.tipo)}
                          {!activeLinks.includes(link) && ` · ${period(link.desde, link.hasta)}`}
                        </span>
                      </Link>
                    </div>
                    {!activeLinks.includes(link) && (
                      <span className="pr-chip">
                        {link.desde.slice(0, 10) > today ? 'Programado' : 'Anterior'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="pr-record-service" aria-labelledby="h-servicios">
            <div className="pr-section-head">
              <h2 id="h-servicios">
                <Clock3 size={18} aria-hidden="true" />
                {program ? 'Participación en el programa' : 'Horarios de recolección'}
              </h2>
            </div>
            <OperacionPredio predioId={p.id} editable={editable} program={program} />
          </section>

          {units.isError && (
            <p className="pr-record-empty" role="alert">
              No se pudieron consultar las unidades.{' '}
              <button className="pr-link-button" type="button" onClick={() => void units.refetch()}>
                Reintentar
              </button>
            </p>
          )}
          {!!units.data?.items.length && (
            <section className="pr-record-section" id="unidades" aria-labelledby="unidades-titulo">
              <header className="pr-record-section-head">
                <h2 id="unidades-titulo">
                  <Building2 size={18} aria-hidden="true" /> Unidades y secciones
                </h2>
              </header>
              <ul className="pr-list">
                {units.data.items.map((unit) => (
                  <li
                    key={unit.id}
                    aria-current={unitFocus === unit.id ? 'true' : undefined}
                    style={
                      unitFocus === unit.id
                        ? { background: 'var(--status-verified-bg)' }
                        : undefined
                    }
                  >
                    <span className="pr-avatar-box pr-mono" aria-hidden="true">
                      {unit.codigo.slice(-2)}
                    </span>
                    <div className="pr-list-main">
                      <strong>{unit.nombre}</strong>
                      <span>
                        {unit.codigo} · {unit.tipo === 'seccion' ? 'Sección' : 'Unidad'}
                      </span>
                    </div>
                    <span className={`pr-chip${unit.activa ? '' : ' is-warn'}`}>
                      {unit.activa ? 'Activa' : 'Inactiva'}
                    </span>
                    <Link
                      className="pr-link"
                      to={
                        unitHref?.(unit.id) ??
                        territoryHref({ predio: p.id, unidad: unit.id }, params)
                      }
                    >
                      Ver
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      <Sheet
        open={sheet === 'datos'}
        title="Historial y otros datos"
        description="Historial, servicios asignados y procedencia del predio seleccionado."
        onClose={closeSheet}
        wide
      >
        {sheet === 'datos' && (
          <div className="pr-record-details">
            {data.asignaciones.length > 0 && (
              <RecordSection id="servicios" title="Asignaciones del padrón">
                <ul className="pr-list">
                  {data.asignaciones.map((a) => (
                    <li key={`a-${a.id}`}>
                      <div className="pr-list-main">
                        <strong>{a.nombre}</strong>
                        <span>Asignación · {period(a.desde, a.hasta)}</span>
                      </div>
                      <span className={`pr-chip${a.estado === 'activa' ? ' is-info' : ''}`}>
                        {a.estado}
                      </span>
                    </li>
                  ))}
                </ul>
              </RecordSection>
            )}

            <RecordSection id="actividad" title="Historial del predio">
              {editable && !usesCloudflareSession && !program && (
                <Button size="sm" variant="outline" onClick={() => setSheet('entrega')}>
                  <ClipboardPlus /> Registrar entrega fuera de visita
                </Button>
              )}
              {!timeline.length ? (
                <p className="pr-record-empty">Sin actividad registrada.</p>
              ) : (
                <>
                  <ol className="pr-timeline">
                    {visible.map((entry) => (
                      <li key={entry.key} className={entry.void ? 'is-void' : undefined}>
                        <strong>{entry.title}</strong>
                        <span>
                          {showDay(entry.when)} · {entry.detail}
                        </span>
                      </li>
                    ))}
                  </ol>
                  {timeline.length > 8 && (
                    <div style={{ padding: '0 20px 16px' }}>
                      <Button variant="outline" size="sm" onClick={() => setShowAll((v) => !v)}>
                        {showAll ? 'Mostrar menos' : `Ver los ${timeline.length} registros`}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </RecordSection>

            <RecordSection id="fuente" title="Datos del expediente">
              <dl className="pr-kv">
                <div>
                  <dt>Estado de la ubicación</dt>
                  <dd>
                    {p.estado_ubicacion}
                    {p.evidencia_ubicacion ? ` · ${p.evidencia_ubicacion}` : ''}
                  </dd>
                </div>
                <div>
                  <dt>Fuente del registro</dt>
                  <dd>{p.sintetica ? 'Datos sintéticos de ensayo' : p.fuente}</dd>
                </div>
                <div>
                  <dt>Código en la fuente</dt>
                  <dd className="pr-mono">{p.fuente_codigo || p.codigo}</dd>
                </div>
                <div>
                  <dt>Última actualización</dt>
                  <dd>{showDay(p.actualizado_en)}</dd>
                </div>
                {p.observaciones && (
                  <div>
                    <dt>Observaciones</dt>
                    <dd>{p.observaciones}</dd>
                  </div>
                )}
              </dl>
              {['administrador', 'gerencia'].includes(user.rol) && <PredioArchive predio={p} />}
            </RecordSection>
          </div>
        )}
      </Sheet>

      <Sheet
        open={sheet === 'entrega'}
        title="Registrar entrega"
        description="Registra una entrega de este predio. Se guarda con fecha, responsable e historial."
        onClose={closeSheet}
      >
        <ActivityComposer
          data={data}
          onClose={closeSheet}
          onSaved={() => {
            setSheet(null);
            setNotice('Entrega guardada · ya aparece en la actividad del expediente.');
            setParams(
              (previous) => {
                const next = new URLSearchParams(previous);
                next.delete('accion');
                return next;
              },
              { replace: true },
            );
          }}
        />
      </Sheet>
      <Sheet
        open={sheet === 'gestionar'}
        title="Gestionar relaciones y servicios"
        description="Vincula personas, asigna servicios y registra participación o entregas de este predio."
        onClose={closeSheet}
      >
        {mutation.isError && (
          <p role="alert" className="pr-error" style={{ marginBottom: 12 }}>
            {mutation.error.message}
          </p>
        )}
        <div data-unsaved-form>
          <PredioDetail
            data={data}
            user={user}
            onEdit={() => setSheet('editar')}
            save={(path, body) => mutation.mutateAsync({ path, data: body })}
            pending={mutation.isPending}
          />
        </div>
      </Sheet>
      <Sheet
        open={sheet === 'editar'}
        title="Editar ficha del predio"
        description="Modifica los datos del predio. Se conserva el historial de cambios."
        onClose={closeSheet}
      >
        {mutation.isError && (
          <p role="alert" className="pr-error" style={{ marginBottom: 12 }}>
            {mutation.error.message}
          </p>
        )}
        <PredioForm
          predio={p as Predio}
          pending={mutation.isPending}
          onCancel={closeSheet}
          onSave={(body) =>
            void mutation
              .mutateAsync({
                path: `/predios/${p.id}`,
                method: 'PUT',
                data: { datos: body, version: p.version },
              })
              .then(() => setSheet(null))
              .catch(() => undefined)
          }
        />
      </Sheet>
    </div>
  );
}
