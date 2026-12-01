import { z } from 'zod';
import {
  nameKey,
  normalizeDocument,
  strip,
} from '../../../backend/src/modules/gestion/padron-contract.ts';
import { newCode } from '../../../backend/src/shared/codigo-qr.ts';
import { failure, fixtureBlocked, json, readInput } from './http.mjs';

const input = z
  .object({
    clave: z.uuid(),
    servicio: z.enum(['organicos', 'reciclables']),
    tipoGenerador: z.enum(['domiciliario', 'no_domiciliario']),
    predioId: z.uuid().nullable(),
    nuevoPredio: z
      .object({
        direccion: z.string().trim().min(4).max(200),
        sector: z.string().trim().max(80).default(''),
        edificioId: z.string().max(80).nullable().optional(),
        lon: z.number().min(-78.62).max(-78.44),
        lat: z.number().min(-5.74).max(-5.55),
      })
      .strict()
      .nullable(),
    representante: z
      .object({ nombre: z.string().trim().min(5).max(160), dni: z.string().max(20).default('') })
      .strict(),
    habitantes: z.number().int().min(1).max(60).nullable().default(null),
    establecimiento: z.string().trim().max(160).default(''),
    tipoEstablecimiento: z.string().trim().max(80).default(''),
    consentimiento: z.literal(true),
    sticker: z.enum(['generar', 'no']).default('generar'),
  })
  .strict()
  .refine((d) => Boolean(d.predioId) !== Boolean(d.nuevoPredio))
  .refine(
    (d) =>
      d.tipoGenerador !== 'no_domiciliario' ||
      (d.establecimiento.length >= 3 && d.habitantes === null),
  );

async function reply(db, d, actor, digest, repeated, status = 200) {
  const row = await db
    .prepare(
      `SELECT e.solicitud,e.responsable_id,p.codigo AS predioCodigo,e.codigo_padron AS codigoPadron,
    CASE WHEN e.sticker IS NOT NULL THEN q.codigo END AS sticker
    FROM empadronamiento_web e JOIN predio p ON p.id=e.predio_id
    LEFT JOIN codigo_qr_web q ON q.predio_id=p.id AND q.revocado_en IS NULL WHERE e.id=?`,
    )
    .bind(d.clave)
    .first();
  if (!row) return null;
  const { solicitud, responsable_id, ...result } = row;
  return solicitud === digest && responsable_id === actor.id
    ? json({ ...result, repetido: repeated }, status)
    : failure(409, 'ENROLL_CONFLICT', 'La clave ya se usó con otra inscripción.');
}

export async function enroll(request, db, actor, test) {
  if (!test) return fixtureBlocked();
  if (actor.rol === 'consulta') return failure(403, 'FORBIDDEN', 'Tu perfil es de consulta.');
  const body = input.safeParse(await readInput(request));
  if (!body.success)
    return failure(400, 'INVALID_INPUT', 'Revisa el predio, el programa y el consentimiento.');
  const d = body.data;
  const document = normalizeDocument(d.representante.dni);
  if (!document.valid || (document.value && document.value.length !== 8))
    return failure(400, 'INVALID_DOCUMENT', 'El DNI de prueba debe tener ocho cifras.');
  const fingerprint = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(d)),
  );
  const digest = [...new Uint8Array(fingerprint)]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
  const previous = await reply(db, d, actor, digest, true);
  if (previous) return previous;
  const service = await db
    .prepare("SELECT id FROM catalogo WHERE tipo='servicio' AND activo=1 AND codigo=?")
    .bind(`SIM-${d.servicio.toUpperCase()}`)
    .first();
  if (!service) return failure(409, 'NO_ACTIVE_SERVICE', 'El programa está desactivado.');
  const newProperty = d.nuevoPredio;
  const property = d.predioId
    ? await db
        .prepare('SELECT id,version,archivado FROM predio WHERE id=?')
        .bind(d.predioId)
        .first()
    : { id: crypto.randomUUID(), version: 1, archivado: 0 };
  if (!property) return failure(404, 'NOT_FOUND', 'No se encontró el predio.');
  if (property.archivado)
    return failure(409, 'ARCHIVED', 'Restaura el predio antes de inscribirlo.');
  if (
    newProperty &&
    (await db
      .prepare('SELECT id FROM predio WHERE trim(direccion)=? COLLATE NOCASE LIMIT 1')
      .bind(newProperty.direccion)
      .first())
  )
    return failure(
      409,
      'USE_EXISTING_PROPERTY',
      'Busca y selecciona el predio que ya tiene esa dirección.',
    );
  const person = document.value
    ? await db
        .prepare('SELECT id,nombre FROM persona_web WHERE documento=?')
        .bind(document.value)
        .first()
    : null;
  if (person && nameKey(person.nombre) !== nameKey(d.representante.nombre))
    return failure(409, 'PERSON_CONFLICT', 'El documento de prueba figura con otro nombre.');
  const personId = person?.id ?? crypto.randomUUID();
  const code = `CAM-${d.clave.toUpperCase()}`;
  const statements = [];
  if (newProperty) {
    const { direccion, sector, lon, lat } = newProperty;
    statements.push(
      db
        .prepare(
          `INSERT INTO predio(id,codigo,direccion,sector,busqueda,ubicacion,estado_ubicacion,evidencia_ubicacion,responsable_id)
      SELECT ?,?,?,?,?,?,'aproximada','Punto marcado en el mapa durante una inscripción de ensayo',?
      WHERE NOT EXISTS (SELECT 1 FROM predio WHERE trim(direccion)=? COLLATE NOCASE)`,
        )
        .bind(
          property.id,
          code,
          direccion,
          sector || null,
          strip(`${code}\n${direccion}\n${sector}`),
          JSON.stringify({ type: 'Point', coordinates: [lon, lat] }),
          actor.id,
          direccion,
        ),
    );
  }
  if (!person)
    statements.push(
      db
        .prepare(
          `INSERT INTO persona_web(id,codigo,nombre,tipo,documento,responsable_id)
    VALUES(?,?,?,'natural',?,?)`,
        )
        .bind(
          personId,
          `PER-${personId}`,
          d.representante.nombre,
          document.value || null,
          actor.id,
        ),
    );
  if (d.sticker === 'generar')
    statements.push(
      db
        .prepare(
          `INSERT INTO codigo_qr_web(codigo,predio_id,generado_por)
    SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM codigo_qr_web WHERE predio_id=? AND revocado_en IS NULL)`,
        )
        .bind(newCode(), property.id, actor.id, property.id),
    );
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  statements.push(
    db
      .prepare(
        `INSERT INTO empadronamiento_web(id,predio_id,predio_version,servicio_id,persona_id,codigo_padron,tipo,
    desde,habitantes,establecimiento,tipo_establecimiento,consentimiento,sticker,solicitud,responsable_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,1,(SELECT codigo FROM codigo_qr_web WHERE ?='generar' AND predio_id=? AND revocado_en IS NULL),?,?)`,
      )
      .bind(
        d.clave,
        property.id,
        property.version,
        service.id,
        personId,
        code,
        d.tipoGenerador,
        date,
        d.habitantes,
        d.establecimiento || null,
        d.tipoEstablecimiento || null,
        d.sticker,
        property.id,
        digest,
        actor.id,
      ),
  );
  try {
    await db.batch(statements);
  } catch (error) {
    const concurrent = await reply(db, d, actor, digest, true);
    if (concurrent) return concurrent;
    const message = String(error?.message);
    if (message.includes('ENROLL_FORBIDDEN'))
      return failure(403, 'FORBIDDEN', 'El permiso o el programa cambió.');
    if (message.includes('ALREADY_ENROLLED'))
      return failure(409, 'ALREADY_ENROLLED', 'El predio ya participa en este programa.');
    if (/ENROLL_CONFLICT|constraint failed|FOREIGN KEY/.test(message))
      return failure(
        409,
        'ENROLL_CONFLICT',
        'El predio, la persona o el sticker cambió. Revisa la inscripción.',
      );
    throw error;
  }
  return reply(db, d, actor, digest, false, 201);
}
