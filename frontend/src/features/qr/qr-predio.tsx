import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, QrCode as QrIcon, RefreshCw } from 'lucide-react';
import { management, showDay } from '@/features/gestion/api';
import { Sheet } from '@/features/product/sheet';
import { formatCode, qrUrl } from './codigo-qr';
import { QrCode } from './qr-code';
import { printLabels } from './qr-print';
import './qr.css';

// Sticker QR del predio en su expediente: verlo, imprimirlo, generarlo si falta o reemplazarlo.
interface PredioQr {
  vigente: {
    codigo: string;
    generadoEn: string;
    escaneos: number;
    ultimoEscaneo: string | null;
  } | null;
  historial: { codigo: string; estado: string }[];
}

export function QrPredio({
  predioId,
  direccion,
  sector,
  editable,
}: {
  predioId: string;
  direccion: string;
  sector: string | null;
  editable: boolean;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [replacing, setReplacing] = useState(false);
  const [motivo, setMotivo] = useState('');
  const query = useQuery({
    queryKey: ['gestion', 'qr-predio', predioId],
    queryFn: ({ signal }) =>
      management<PredioQr>(`/predios/${predioId}/qr`, 'GET', undefined, signal),
    retry: false,
  });
  const refresh = () =>
    void client.invalidateQueries({ queryKey: ['gestion', 'qr-predio', predioId] });
  const generate = useMutation({
    mutationFn: () => management(`/predios/${predioId}/qr`, 'POST', {}),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (codigo: string) =>
      management(`/qr/${codigo}/revocar`, 'POST', { motivo, regenerar: true }),
    onSuccess: () => {
      setReplacing(false);
      setMotivo('');
      refresh();
    },
  });
  const current = query.data?.vigente;
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="qr-predio-atajo"
        aria-label="Abrir etiqueta QR del predio"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">
          {current ? <QrCode value={qrUrl(current.codigo)} size={116} /> : <QrIcon size={32} />}
        </span>
        <span>Etiqueta QR</span>
      </button>
      <Sheet
        open={open}
        title="Etiqueta QR"
        description="Consulta, imprime o actualiza el código de este predio."
        onClose={() => {
          setOpen(false);
          setReplacing(false);
          setMotivo('');
          requestAnimationFrame(() => trigger.current?.focus());
        }}
      >
        <section
          className="qr-predio"
          aria-label="Código QR de este predio"
          data-testid="qr-predio"
        >
          <div className="qr-predio-cuerpo">
            {query.isPending ? (
              <p role="status">Cargando…</p>
            ) : query.isError ? (
              <p role="alert">
                No se pudo consultar el código QR.{' '}
                <button
                  className="pr-link-button"
                  type="button"
                  onClick={() => void query.refetch()}
                >
                  Reintentar
                </button>
              </p>
            ) : current ? (
              <>
                <QrCode
                  value={qrUrl(current.codigo)}
                  size={124}
                  title={`QR del predio ${formatCode(current.codigo)}`}
                />
                <div className="qr-predio-datos">
                  <strong className="pr-mono" data-testid="qr-codigo">
                    {formatCode(current.codigo)}
                  </strong>
                  <span>Entregado {showDay(current.generadoEn.slice(0, 10))}</span>
                  <span>
                    {current.escaneos} escaneos
                    {current.ultimoEscaneo
                      ? ` · último ${showDay(current.ultimoEscaneo.slice(0, 10))}`
                      : ''}
                  </span>
                  <div className="qr-predio-acciones">
                    <button
                      type="button"
                      onClick={() => printLabels([{ codigo: current.codigo, direccion, sector }])}
                    >
                      <Printer size={14} aria-hidden="true" /> Imprimir
                    </button>
                    {editable && (
                      <button type="button" onClick={() => setReplacing(!replacing)}>
                        <RefreshCw size={14} aria-hidden="true" /> Reemplazar
                      </button>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="qr-predio-vacio">
                <QrIcon size={22} aria-hidden="true" />
                <span>Este predio aún no tiene un código QR.</span>
                {editable && (
                  <button
                    type="button"
                    className="is-primary"
                    disabled={generate.isPending}
                    onClick={() => generate.mutate()}
                    data-testid="qr-generar"
                  >
                    Generar código QR
                  </button>
                )}
              </div>
            )}
          </div>
          {(generate.isError || revoke.isError) && (
            <p role="alert">{generate.error?.message ?? revoke.error?.message}</p>
          )}
          {replacing && current && (
            <form
              className="qr-predio-reemplazo"
              onSubmit={(event) => {
                event.preventDefault();
                revoke.mutate(current.codigo);
              }}
            >
              <label htmlFor="qr-motivo">
                ¿Por qué se reemplaza? El sticker anterior dejará de funcionar.
              </label>
              <input
                id="qr-motivo"
                required
                minLength={5}
                placeholder="Ej.: sticker dañado por la lluvia"
                value={motivo}
                onChange={(event) => setMotivo(event.target.value)}
              />
              <button
                type="submit"
                className="is-primary"
                disabled={motivo.trim().length < 5 || revoke.isPending}
              >
                Generar uno nuevo
              </button>
            </form>
          )}
        </section>
      </Sheet>
    </>
  );
}
