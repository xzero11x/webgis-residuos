import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { CheckCircle2, LocateFixed } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { management } from '@/features/gestion/api';
import { usesCloudflareSession } from '@/config/env';
import { loadMapRuntime } from '@/features/bagua-master/map/runtime';
import { buildStyle } from '@/features/bagua-master/map/style';
import { CENTER } from '@/features/bagua-master/config';
import { Sheet } from '@/features/product/sheet';
import { QrCode } from '@/features/qr/qr-code';
import './padron.css';

// Empadronamiento corto en campo: el promotor marca la vivienda en el mapa (o la elige si ya existe),
// anota al representante, elige el programa, el participante acepta el uso de sus datos y sale el código
// del padrón con su sticker. Un formulario, sin pasos ocultos, pensado para el celular.

type Kind = 'organicos' | 'reciclables';
type Generator = 'domiciliario' | 'no_domiciliario';
interface Existing {
  id: string;
  codigo: string;
  direccion: string;
}
interface Result {
  predioCodigo: string;
  codigoPadron: string;
  sticker: string | null;
  repetido?: boolean;
}
const CONSENT_TEXT =
  'Autorizo a la Municipalidad Provincial de Bagua a registrar mi nombre, DNI y dirección solo para el programa de segregación de residuos y su recolección. Puedo pedir que se corrijan o eliminen en la Gerencia de Gestión Ambiental (Ley 29733).';

export function Empadronar({
  open,
  onClose,
  initialKind,
  fixedKind = false,
}: {
  open: boolean;
  onClose: () => void;
  initialKind: Kind;
  fixedKind?: boolean;
}) {
  return (
    <Sheet
      open={open}
      title="Inscribir participante"
      description="Empadronamiento en el programa de segregación"
      onClose={onClose}
    >
      {open && <EnrollForm initialKind={initialKind} fixedKind={fixedKind} onClose={onClose} />}
    </Sheet>
  );
}

function EnrollForm({
  initialKind,
  fixedKind,
  onClose,
}: {
  initialKind: Kind;
  fixedKind: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [generator, setGenerator] = useState<Generator>('domiciliario');
  const [point, setPoint] = useState<{ lon: number; lat: number; edificio: string | null } | null>(
    null,
  );
  // null = lo que corresponde por defecto (el predio de la edificación si existe, si no uno nuevo).
  const [choice, setChoice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Existing | null>(null);
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [clave] = useState(() => crypto.randomUUID());
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);

  const linked = useQuery({
    queryKey: ['gestion', 'edificio-predios', point?.edificio],
    queryFn: ({ signal }) =>
      management<{ items: Existing[] }>(
        `/empadronamiento/predios?edificio=${encodeURIComponent(point!.edificio!)}`,
        'GET',
        undefined,
        signal,
      ),
    enabled: !!point?.edificio && !usesCloudflareSession,
  });
  const found = useQuery({
    queryKey: ['gestion', 'empadronar-predio', search.trim()],
    queryFn: async ({ signal }) =>
      usesCloudflareSession
        ? (
            await management<{ predios: (Existing & { archivado: boolean })[] }>(
              `/busqueda?q=${encodeURIComponent(search.trim())}`,
              'GET',
              undefined,
              signal,
            )
          ).predios.filter((p) => !p.archivado)
        : (
            await management<{ items: Existing[] }>(
              `/empadronamiento/predios?q=${encodeURIComponent(search.trim())}`,
              'GET',
              undefined,
              signal,
            )
          ).items,
    enabled: !selected && search.trim().length >= 4,
  });
  const existing = linked.data?.items ?? [];
  const chosen = selected?.id ?? choice ?? (existing.length === 1 ? existing[0]!.id : 'nuevo');
  const setChosen = setChoice;

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    let disposed = false;
    let cleanup = () => {};
    void loadMapRuntime().then((maplibre) => {
      if (disposed) return;
      const instance = new maplibre.Map({
        container: node,
        style: buildStyle('positron'),
        center: CENTER,
        zoom: 16.5,
        attributionControl: false,
        fadeDuration: 0,
      });
      instance.on('click', (event) => {
        const hit = instance.queryRenderedFeatures(event.point, { layers: ['bm-edificios'] })[0];
        const id = (hit?.properties?.id as string | undefined) ?? null;
        setPoint({ lon: event.lngLat.lng, lat: event.lngLat.lat, edificio: id });
        setChoice(null);
        setSelected(null);
        if (!marker.current) {
          const pin = document.createElement('div');
          pin.className = 'em-pin';
          marker.current = new maplibre.Marker({ element: pin });
        }
        marker.current.setLngLat(event.lngLat).addTo(instance);
      });
      map.current = instance;
      const observer = new ResizeObserver(() => instance.resize());
      observer.observe(node);
      cleanup = () => {
        observer.disconnect();
        instance.remove();
        map.current = null;
        marker.current = null;
      };
    });
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  function locate() {
    navigator.geolocation?.getCurrentPosition(
      (p) => map.current?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 18.5 }),
      () => undefined,
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      management<Result>('/empadronamiento', 'POST', body),
    onSuccess: (data) => {
      setResult(data);
      void client.invalidateQueries({ queryKey: ['gestion'] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (usesCloudflareSession && !point && !selected) return;
    const form = new FormData(event.currentTarget);
    const text = (k: string) => String(form.get(k) ?? '').trim();
    save.mutate({
      clave,
      servicio: kind,
      tipoGenerador: generator,
      predioId: chosen !== 'nuevo' ? chosen : null,
      nuevoPredio:
        chosen === 'nuevo'
          ? {
              direccion: text('direccion'),
              sector: text('sector'),
              edificioId: usesCloudflareSession ? null : (point?.edificio ?? null),
              lon: point?.lon ?? null,
              lat: point?.lat ?? null,
            }
          : null,
      representante: { nombre: text('nombre'), dni: text('dni') },
      habitantes:
        generator === 'domiciliario' && text('habitantes') ? Number(text('habitantes')) : null,
      establecimiento: generator === 'no_domiciliario' ? text('establecimiento') : '',
      tipoEstablecimiento: generator === 'no_domiciliario' ? text('tipoEstablecimiento') : '',
      consentimiento: true,
      sticker: form.get('sticker') ? 'generar' : 'no',
    });
  }

  if (result)
    return (
      <div className="em-listo" data-testid="em-listo">
        <CheckCircle2 size={32} color="#15803d" aria-hidden="true" />
        <strong>Inscrito con el código {result.codigoPadron}</strong>
        <span>Predio {result.predioCodigo}</span>
        {result.sticker && (
          <>
            <QrCode
              value={`${window.location.origin}/bagua-master/q/${result.sticker}`}
              size={150}
              title={`Sticker ${result.sticker}`}
            />
            <span className="pr-mono">
              {result.sticker.slice(0, 4)}-{result.sticker.slice(4)}
            </span>
            <span className="op-nota">
              Guarda el código o solicita a administración que imprima la etiqueta.
            </span>
          </>
        )}
        <Button onClick={onClose}>Listo</Button>
      </div>
    );
  return (
    <form className="em" onSubmit={submit} data-testid="em-form">
      <section>
        <p className="op-subtitulo">1. Busca el predio o indica la dirección</p>
        <div className="gm-form">
          <label>
            Predio existente
            <input
              type="search"
              className="pr-field"
              value={search}
              placeholder="Código o dirección (4 caracteres mínimo)"
              onChange={(event) => {
                setSearch(event.target.value);
                setSelected(null);
              }}
              maxLength={100}
            />
          </label>
          {selected ? (
            <p role="status">
              {selected.codigo} · {selected.direccion}
            </p>
          ) : found.isError ? (
            <p role="alert">No se pudo buscar el predio.</p>
          ) : (
            found.data && (
              <ul className="gm-records">
                {found.data.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="pr-link-button" onClick={() => setSelected(p)}>
                      {p.codigo} · {p.direccion}
                    </button>
                  </li>
                ))}
              </ul>
            )
          )}
        </div>
        <p className="op-nota">Marca la ubicación en el mapa cuando la conozcas.</p>
        <div
          className="em-mapa"
          ref={element}
          role="application"
          aria-label="Mapa para marcar la vivienda"
        />
        {!usesCloudflareSession && (
          <Button type="button" variant="ghost" size="sm" onClick={locate}>
            <LocateFixed size={14} aria-hidden="true" /> Ir a mi ubicación
          </Button>
        )}
        {point && existing.length > 0 && (
          <fieldset className="op-checks">
            <legend>Esta edificación ya tiene predio</legend>
            {existing.map((p) => (
              <label key={p.id}>
                <input
                  type="radio"
                  name="predio"
                  checked={chosen === p.id}
                  onChange={() => setChosen(p.id)}
                />
                {p.codigo} · {p.direccion}
              </label>
            ))}
            <label>
              <input
                type="radio"
                name="predio"
                checked={chosen === 'nuevo'}
                onChange={() => setChosen('nuevo')}
              />
              Es otra vivienda o local
            </label>
          </fieldset>
        )}
        {chosen === 'nuevo' && (
          <div className="op-form-grid">
            <label>
              Dirección
              <input
                className="pr-field"
                name="direccion"
                required
                minLength={4}
                maxLength={200}
                placeholder="Jr. Amazonas 345"
              />
            </label>
            <label>
              Sector
              <input className="pr-field" name="sector" maxLength={80} placeholder="Cercado" />
            </label>
          </div>
        )}
      </section>
      <section>
        <p className="op-subtitulo">
          {fixedKind
            ? `2. Inscripción en ${kind === 'organicos' ? 'Orgánicos' : 'Reciclaje'}`
            : '2. Programa'}
        </p>
        <div className="pd-paso">
          {!fixedKind && (
            <div className="pr-segmented" role="group" aria-label="Programa">
              {(['organicos', 'reciclables'] as Kind[]).map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {k === 'organicos' ? 'Orgánicos' : 'Reciclaje'}
                </button>
              ))}
            </div>
          )}
          <div className="pr-segmented" role="group" aria-label="Tipo">
            {(['domiciliario', 'no_domiciliario'] as Generator[]).map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={generator === g}
                onClick={() => setGenerator(g)}
              >
                {g === 'domiciliario' ? 'Vivienda' : 'Negocio o institución'}
              </button>
            ))}
          </div>
        </div>
        {generator === 'domiciliario' ? (
          <label>
            Personas que viven ahí
            <input
              className="pr-field"
              name="habitantes"
              type="number"
              inputMode="numeric"
              min={1}
              max={60}
            />
          </label>
        ) : (
          <div className="op-form-grid">
            <label>
              Nombre del establecimiento
              <input
                className="pr-field"
                name="establecimiento"
                required
                minLength={3}
                maxLength={160}
              />
            </label>
            <label>
              Tipo
              <input
                className="pr-field"
                name="tipoEstablecimiento"
                maxLength={80}
                placeholder="Bodega, restaurante…"
              />
            </label>
          </div>
        )}
      </section>
      <section>
        <p className="op-subtitulo">3. Representante</p>
        <div className="op-form-grid">
          <label>
            Nombre y apellidos
            <input
              className="pr-field"
              name="nombre"
              required
              minLength={5}
              maxLength={160}
              autoComplete="off"
            />
          </label>
          <label>
            DNI
            <input
              className="pr-field"
              name="dni"
              inputMode="numeric"
              pattern="[0-9]{8}"
              maxLength={8}
              autoComplete="off"
            />
          </label>
        </div>
      </section>
      <label className="em-consent">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          required
        />
        <span>
          {usesCloudflareSession
            ? 'Confirmo que la inscripción contiene solo datos ficticios de ensayo.'
            : CONSENT_TEXT}
        </span>
      </label>
      <label className="op-check-linea">
        <input type="checkbox" name="sticker" /> Generar etiqueta QR
      </label>
      {save.isError && (
        <p role="alert" className="pr-error">
          {save.error instanceof Error ? save.error.message : 'No se pudo inscribir.'}
        </p>
      )}
      <div className="pr-actions">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          type="submit"
          disabled={(usesCloudflareSession && !point && !selected) || !consent || save.isPending}
          data-testid="em-inscribir"
        >
          Inscribir
        </Button>
      </div>
      {!point && !selected && (
        <p className="op-nota">
          {usesCloudflareSession
            ? 'Selecciona un predio o marca su ubicación en el mapa.'
            : 'Puedes inscribir sin marcar el mapa si ya indicaste la dirección.'}
        </p>
      )}
    </form>
  );
}
