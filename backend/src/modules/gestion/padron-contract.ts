import { z } from 'zod';

// ---------------------------------------------------------------- direcciones
export const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const STREET_TYPES: [RegExp, string][] = [
  [/^(jr|jiron)\b\.?\s*/, 'jr '],
  [/^(av|avda|avenida)\b\.?\s*/, 'av '],
  [/^(psje|pje|pasaje)\b\.?\s*/, 'psje '],
  [/^(ca|calle|cl)\b\.?\s*/, 'calle '],
  [/^(prol|prolongacion)\b\.?\s*/, 'prol '],
  [/^(carr|carretera)\b\.?\s*/, 'carr '],
];
/**
 * «JR. AMAZONAS N° 345», «Jirón Amazonas 345» y «jr amazonas 345» → { calle: 'jr amazonas', numero: 345 }.
 * El número de puerta es el último número que no forma parte del nombre («Av. 28 de Julio 792»).
 */
export function parseAddress(raw: string) {
  let s = strip(raw)
    .replace(/\bn\s*[°º]/g, ' ')
    .replace(/[.,;:()]/g, ' ')
    .replace(/\b(nro|num|numero)\b/g, ' ')
    .replace(/[#°º]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [re, t] of STREET_TYPES)
    if (re.test(s)) {
      s = s.replace(re, t);
      break;
    }
  const tokens = s.split(' ');
  let index = -1;
  for (let i = tokens.length - 1; i >= 1; i--)
    if (/^\d{1,5}(-?[a-z])?$/.test(tokens[i]!) && tokens[i + 1] !== 'de') {
      index = i;
      break;
    }
  if (index < 0) return { calle: tokens.join(' '), numero: null as number | null, interior: '' };
  return {
    calle: tokens.slice(0, index).join(' '),
    numero: Number(tokens[index]!.replace(/\D/g, '')),
    // «413-A»: la letra distingue otra puerta o interior del mismo número.
    interior: tokens[index]!.replace(/[^a-z]/g, ''),
  };
}
export const keyOf = (a: ReturnType<typeof parseAddress>) =>
  `${a.calle}|${a.numero ?? ''}${a.interior}`;
export const addressKey = (raw: string) => {
  return keyOf(parseAddress(raw));
};
/** DNI de 8 cifras (Excel suele borrar el cero inicial) o RUC de 11. */
export function normalizeDocument(raw: string | undefined | null) {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (!digits) return { value: null as string | null, fixed: false, valid: true };
  if (digits.length === 7) return { value: `0${digits}`, fixed: true, valid: true };
  return { value: digits, fixed: false, valid: digits.length === 8 || digits.length === 11 };
}
export const nameKey = (s: string) =>
  strip(s)
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
export const isCompany = (name: string, doc: string | null) =>
  /\b(s\.?a\.?c|e\.?i\.?r\.?l|s\.?r\.?l|s\.?a)\.?$/i.test(name.trim()) || doc?.length === 11;

// ---------------------------------------------------------------- entrada
const rowInput = z
  .object({
    fila: z.number().int().min(1).max(100000),
    codigo: z.string().trim().max(30).default(''),
    codigoPredio: z.string().trim().max(60).optional(),
    direccion: z.string().trim().max(200).default(''),
    representante: z.string().trim().max(160).default(''),
    dni: z.string().trim().max(20).default(''),
    habitantes: z.string().trim().max(10).default(''),
    sector: z.string().trim().max(80).default(''),
    establecimiento: z.string().trim().max(160).default(''),
    tipoEstablecimiento: z.string().trim().max(80).default(''),
  })
  .strict();
export const importInput = z
  .object({
    servicio: z.enum(['organicos', 'reciclables']),
    tipoGenerador: z.enum(['domiciliario', 'no_domiciliario']),
    archivo: z.string().trim().min(1).max(200),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    filas: z.array(rowInput).min(1).max(3000),
  })
  .strict();
export type ImportInput = z.infer<typeof importInput>;
