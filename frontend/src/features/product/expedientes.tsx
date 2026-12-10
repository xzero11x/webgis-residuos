import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Upload } from 'lucide-react';
import { Imports } from '@/features/gestion/gestion-page';
import { ImportarPadron } from '@/features/padron/importar-padron';
import { Button } from '@/components/ui/button';
import { usesCloudflareSession } from '@/config/env';
import { management, type Person, type Predio, type User } from '@/features/gestion/api';
import { PredioForm } from '@/features/gestion/predio-form';
import { useWorkspaceEdits } from '@/features/gestion/workspace-edits-context';
import '@/features/gestion/gestion.css';
import { Sheet } from './sheet';
import { RevisionesPendientes } from './revision-campo';
import { SessionGate } from './session';

const locationChip = (state: string) =>
  state === 'verificada'
    ? { label: 'Verificada', tone: ' is-info' }
    : state === 'aproximada'
      ? { label: 'Aproximada', tone: ' is-warn' }
      : state === 'conflictiva'
        ? { label: 'En conflicto', tone: ' is-danger' }
        : { label: 'Pendiente', tone: '' };

export function ExpedientesPage() {
  return (
    <SessionGate>
      {(user) => (
        <div className="pr-page pr-embed">
          <Records user={user} />
        </div>
      )}
    </SessionGate>
  );
}

function Records({ user }: { user: User }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const edits = useWorkspaceEdits();
  const personal = user.rol !== 'consulta';
  const building = personal ? params.get('edificio') : null;
  const recordPath = (id: string) =>
    building
      ? `/bagua-master/mapa?${new URLSearchParams({ predio: id, espacial: 'revision', edificio_revision: building })}`
      : `/bagua-master/padron/predio/${id}`;
  const peopleEnabled = personal;
  const view = params.get('vista') === 'personas' && peopleEnabled ? 'personas' : 'predios';
  const previous = (
    useLocation().state as {
      padron?: {
        search: string;
        status: string;
        sector: string;
        service: string;
        archive: string;
      };
    } | null
  )?.padron;
  const [search, setSearch] = useState(params.get('q') ?? previous?.search ?? '');
  const [term, setTerm] = useState(search);
  const [status, setStatus] = useState(previous?.status ?? '');
  const [sector, setSector] = useState(previous?.sector ?? '');
  const [service, setService] = useState(previous?.service ?? '');
  const [archive, setArchive] = useState(previous?.archive ?? 'activos');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [reviews, setReviews] = useState(false);
  const [importKind, setImportKind] = useState(usesCloudflareSession ? 'participantes' : 'predios');
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const predios = useQuery({
    queryKey: ['gestion', 'predios', term, status, page, archive, sector, service],
    queryFn: ({ signal }) =>
      management<{
        items: Predio[];
        total: number;
        page: number;
        pageSize: number;
        sectores: string[];
      }>(
        `/predios?${new URLSearchParams({ q: term, archivo: archive, page: String(page), ...(status ? { ubicacion: status } : {}), ...(sector ? { sector } : {}), ...(service ? { servicio: service } : {}) })}`,
        'GET',
        undefined,
        signal,
      ),
    enabled: view === 'predios',
    placeholderData: (previous) => previous,
  });
  const catalog = useQuery({
    queryKey: ['gestion', 'catalogos'],
    queryFn: ({ signal }) =>
      management<{ servicios: { id: string; nombre: string; activo: boolean }[] }>(
        '/catalogos',
        'GET',
        undefined,
        signal,
      ),
  });
  const people = useQuery({
    queryKey: ['gestion', 'personas', term],
    queryFn: ({ signal }) =>
      management<{ items: Person[] }>(
        `/personas?${new URLSearchParams({ q: term })}`,
        'GET',
        undefined,
        signal,
      ),
    enabled: view === 'personas',
  });
  const create = useMutation({
    mutationFn: (data: unknown) => management<Predio>('/predios', 'POST', data),
    onSuccess: async (record) => {
      edits.saved();
      await client.invalidateQueries({ queryKey: ['gestion'] });
      setCreating(false);
      navigate(recordPath(record.id));
    },
  });
  const data = predios.data;
  const setView = (next: 'predios' | 'personas') =>
    setParams((previous) => {
      const updated = new URLSearchParams(previous);
      if (next === 'personas') updated.set('vista', 'personas');
      else updated.delete('vista');
      return updated;
    });

  return (
    <div className="pr-container">
      <header className="pr-page-head">
        <div>
          <h1>Padrón municipal</h1>
          <p>Predios, personas y sus vínculos con los servicios de recolección.</p>
        </div>
        {personal && view === 'predios' && (
          <div className="mvp-actions">
            <Button onClick={() => setCreating(true)}>
              <Plus /> Nuevo predio
            </Button>
            {!usesCloudflareSession && (
              <Button variant="ghost" onClick={() => setReviews(true)}>
                Revisiones de campo
              </Button>
            )}
            <Button variant="outline" onClick={() => setImporting(true)}>
              <Upload size={16} /> Importar
            </Button>
          </div>
        )}
      </header>

      <div className="pr-toolbar">
        <div className="pr-segmented" role="group" aria-label="Tipo de expediente">
          <button
            type="button"
            aria-pressed={view === 'predios'}
            onClick={() => setView('predios')}
          >
            Predios
          </button>
          {peopleEnabled && (
            <button
              type="button"
              aria-pressed={view === 'personas'}
              onClick={() => setView('personas')}
            >
              Personas
            </button>
          )}
        </div>
        <label
          className="pr-field"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: '1 1 240px',
            maxWidth: 380,
          }}
        >
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label={view === 'predios' ? 'Filtrar predios' : 'Filtrar personas'}
            placeholder={view === 'predios' ? 'Código, dirección o sector' : 'Nombre o código'}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            style={{
              flex: 1,
              border: 0,
              outline: 0,
              background: 'transparent',
              font: 'inherit',
              color: 'inherit',
              minWidth: 0,
            }}
          />
        </label>
        {view === 'predios' && (
          <>
            <select
              className="pr-field"
              aria-label="Sector"
              value={sector}
              onChange={(e) => {
                setSector(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos los sectores</option>
              {data?.sectores?.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <select
              className="pr-field"
              aria-label="Servicio"
              value={service}
              onChange={(e) => {
                setService(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos los servicios</option>
              {catalog.data?.servicios
                .filter((s) => s.activo)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
            </select>
            <select
              className="pr-field"
              aria-label="Ubicación"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Toda ubicación</option>
              <option value="pendiente">Pendiente</option>
              <option value="aproximada">Aproximada</option>
              <option value="verificada">Verificada</option>
              <option value="conflictiva">En conflicto</option>
            </select>
            <select
              className="pr-field"
              aria-label="Estado del padrón"
              value={archive}
              onChange={(event) => {
                setArchive(event.target.value);
                setPage(1);
              }}
            >
              <option value="activos">Activos</option>
              <option value="archivados">Archivados</option>
              <option value="todos">Todos</option>
            </select>
          </>
        )}
      </div>

      {view === 'predios' ? (
        predios.isPending ? (
          <div
            className="pr-skeleton"
            style={{ height: 320 }}
            role="status"
            aria-label="Cargando predios"
          />
        ) : predios.isError || !data ? (
          <div className="pr-card pr-empty" role="alert">
            <strong>No se pudo cargar el padrón</strong>
            <div style={{ marginTop: 8 }}>
              <Button variant="outline" onClick={() => void predios.refetch()}>
                Reintentar
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="pr-table" role="table" aria-label="Predios">
              <div className="pr-row is-head" role="row">
                <span role="columnheader">Código</span>
                <span role="columnheader">Dirección</span>
                <span role="columnheader">Sector y uso</span>
                <span role="columnheader">Ubicación</span>
              </div>
              {!data.items.length ? (
                <div className="pr-empty" role="row">
                  <strong>Sin coincidencias</strong>
                  Cambia la búsqueda o los filtros.
                </div>
              ) : (
                data.items.map((p) => {
                  const chip = locationChip(p.estado_ubicacion);
                  return (
                    <Link
                      key={p.id}
                      role="row"
                      className="pr-row"
                      to={recordPath(p.id)}
                      state={{ padron: { search, status, sector, service, archive } }}
                    >
                      <span role="cell" className="pr-mono">
                        {p.codigo}
                        {p.archivado && <span className="pr-sub">Archivado</span>}
                      </span>
                      <span role="cell">
                        <strong>{p.direccion}</strong>
                        {p.sintetica && <span className="pr-sub">Registro sintético</span>}
                      </span>
                      <span role="cell">
                        {p.sector || 'Sector sin información'}
                        <span className="pr-sub">{p.uso || 'Uso sin información'}</span>
                      </span>
                      <span role="cell" className={`pr-chip${chip.tone}`}>
                        {chip.label}
                      </span>
                    </Link>
                  );
                })
              )}
            </div>
            <div className="pr-pagination">
              <span>
                {data.total.toLocaleString('es-PE')} expedientes · página {page}
              </span>
              <span style={{ display: 'flex', gap: 8 }}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page === 1}
                  onClick={() => setPage((v) => v - 1)}
                >
                  Anterior
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page * data.pageSize >= data.total}
                  onClick={() => setPage((v) => v + 1)}
                >
                  Siguiente
                </Button>
              </span>
            </div>
          </>
        )
      ) : people.isPending ? (
        <div
          className="pr-skeleton"
          style={{ height: 240 }}
          role="status"
          aria-label="Cargando personas"
        />
      ) : people.isError ? (
        <div className="pr-card pr-empty" role="alert">
          <strong>No se pudo consultar personas</strong>
          <div style={{ marginTop: 8 }}>
            <Button variant="outline" onClick={() => void people.refetch()}>
              Reintentar
            </Button>
          </div>
        </div>
      ) : (
        <div className="pr-card">
          {!people.data.items.length ? (
            <div className="pr-empty">
              <strong>Sin personas coincidentes</strong>
            </div>
          ) : (
            <ul className="pr-list">
              {people.data.items.map((person) => (
                <li key={person.id}>
                  <div className="pr-list-main">
                    <strong>
                      <Link className="pr-link" to={`/bagua-master/padron/persona/${person.id}`}>
                        {person.nombre}
                      </Link>
                    </strong>
                    <span className="pr-mono">{person.codigo}</span>
                  </div>
                  <span className="pr-chip">
                    {person.tipo === 'juridica' ? 'Jurídica' : 'Natural'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Sheet
        open={reviews}
        title="Revisiones de campo"
        description="Cambios de padrón informados por operarios."
        onClose={() => setReviews(false)}
      >
        {reviews && <RevisionesPendientes />}
      </Sheet>
      <Sheet
        open={importing}
        title="Importar al padrón"
        description="Cargar, revisar y confirmar registros."
        onClose={() => setImporting(false)}
      >
        {importing && (
          <>
            {!usesCloudflareSession && (
              <div className="pr-segmented mvp-service-views" aria-label="Tipo de padrón">
                <button
                  type="button"
                  aria-pressed={importKind === 'predios'}
                  onClick={() => setImportKind('predios')}
                >
                  Predios
                </button>
                <button
                  type="button"
                  aria-pressed={importKind === 'participantes'}
                  onClick={() => setImportKind('participantes')}
                >
                  Participantes
                </button>
              </div>
            )}
            {importKind === 'predios' ? (
              <Imports canReviewBatches={user.rol === 'administrador'} />
            ) : (
              <ImportarPadron />
            )}
          </>
        )}
      </Sheet>
      <Sheet
        open={creating}
        title="Nuevo predio"
        description="Registra un predio. Podrás vincular personas y servicios desde su expediente."
        onClose={() => edits.run(() => setCreating(false))}
      >
        {create.isError && (
          <p role="alert" className="pr-error" style={{ marginBottom: 12 }}>
            {create.error.message}
          </p>
        )}
        <div data-unsaved-form>
          <PredioForm
            pending={create.isPending}
            onCancel={() => edits.run(() => setCreating(false))}
            onSave={(body) => create.mutate(body)}
          />
        </div>
      </Sheet>
    </div>
  );
}
