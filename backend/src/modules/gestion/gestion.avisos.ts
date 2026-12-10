import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AppError } from '../../shared/app-error.js';
import { audit, transaction } from './gestion.repository.js';
import type { User } from './gestion.schema.js';

// Ajuste del servicio: cambios de programación con motivo y avisos que llegan al vecino (sticker y
// consulta por punto), al chofer (ruta del día) y al promotor (recorrido de campo).

const day = z.iso.date();
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const weekDays = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'Días repetidos.');
const validShift = (start: string, end: string) =>
  end > start || (end === '00:00' && start !== end);
const serviceName = {
  convencional: 'No aprovechables',
  reciclables: 'Aprovechables',
  organicos: 'Orgánicos',
};

export const noticeInput = z
  .object({
    tipo: z.enum(['suspension', 'cambio_horario', 'informativo']),
    titulo: z.string().trim().min(5).max(120),
    mensaje: z.string().trim().min(5).max(600),
    programaciones: z.array(z.string().trim().min(2).max(40)).max(20).default([]),
    desde: day,
    hasta: day,
  })
  .strict()
  .refine((v) => v.hasta >= v.desde, {
    message: 'El aviso termina antes de empezar.',
    path: ['hasta'],
  });

export const scheduleChange = z
  .object({
    dias: weekDays,
    horaInicio: hhmm,
    horaFin: hhmm,
    vehiculo: z.string().trim().max(80),
    vehiculoPlaca: z.string().trim().max(12).nullable().default(null),
    operador: z.string().trim().max(120),
    sectores: z.array(z.string().trim().min(2).max(60)).max(20),
    motivo: z.string().trim().min(5).max(300),
    desde: day,
    hasta: day.nullable().default(null),
    aviso: z
      .object({
        titulo: z.string().trim().min(5).max(120),
        mensaje: z.string().trim().min(5).max(600),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict()
  .refine((v) => validShift(v.horaInicio, v.horaFin), {
    message: 'Selecciona una hora de fin posterior al inicio o medianoche.',
    path: ['horaFin'],
  })
  .refine((v) => !v.hasta || v.hasta >= v.desde, {
    message: 'La fecha final debe ser igual o posterior al inicio.',
    path: ['hasta'],
  });

const DAY_NAMES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
export const describeDays = (days: number[]) => {
  const names = [...days].sort((a, b) => a - b).map((d) => DAY_NAMES[d - 1]!);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names[0]!;
};

export function createNoticesRouter(pool: Pool, auth: { write: RequestHandler }) {
  const router = Router();
  const staff: RequestHandler = (_req, res, next) => {
    if ((res.locals.user as User).rol === 'consulta')
      throw new AppError(403, 'FORBIDDEN', 'Tu perfil no publica avisos.');
    next();
  };

  router.get('/avisos', async (req, res) => {
    const q = z
      .object({ todos: z.enum(['0', '1']).default('0') })
      .strict()
      .parse(req.query);
    const rows = (
      await pool.query(
        `SELECT a.id,a.tipo,a.titulo,a.mensaje,a.programaciones,a.desde::text,a.hasta::text,a.retirado,
                a.motivo_retiro AS "motivoRetiro",a.creado_en AS "creadoEn",u.nombre AS "publicadoPor",
                (a.hasta >= (now() AT TIME ZONE 'America/Lima')::date AND NOT a.retirado) AS vigente
         FROM bagua_master.aviso_servicio a LEFT JOIN gestion.usuario u ON u.id=a.publicado_por
         WHERE $1 OR (NOT a.retirado AND a.hasta >= (now() AT TIME ZONE 'America/Lima')::date - 30)
         ORDER BY a.desde DESC,a.creado_en DESC LIMIT 200`,
        [q.todos === '1'],
      )
    ).rows;
    res.json({ items: rows });
  });

  router.post('/avisos', auth.write, staff, async (req, res) => {
    const d = noticeInput.parse(req.body);
    const user = res.locals.user as User;
    const row = await transaction(pool, async (c) => {
      if (d.programaciones.length) {
        const known = (
          await c.query('SELECT id FROM bagua_master.ruta_programacion WHERE id=ANY($1)', [
            d.programaciones,
          ])
        ).rows.map((r) => r.id as string);
        const unknown = d.programaciones.filter((p) => !known.includes(p));
        if (unknown.length)
          throw new AppError(400, 'UNKNOWN_PROGRAM', `Programación desconocida: ${unknown[0]}.`);
      }
      const created = (
        await c.query(
          `INSERT INTO bagua_master.aviso_servicio(tipo,titulo,mensaje,programaciones,desde,hasta,publicado_por)
           VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,tipo,titulo,desde::text,hasta::text`,
          [d.tipo, d.titulo, d.mensaje, d.programaciones, d.desde, d.hasta, user.id],
        )
      ).rows[0];
      await audit(c, user, null, 'aviso.publicado', null, { ...created, ...d });
      return created;
    });
    res.status(201).json(row);
  });

  router.post('/avisos/:id/retirar', auth.write, staff, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const d = z
      .object({ motivo: z.string().trim().min(5).max(300) })
      .strict()
      .parse(req.body);
    const user = res.locals.user as User;
    await transaction(pool, async (c) => {
      const row = (
        await c.query(
          'UPDATE bagua_master.aviso_servicio SET retirado=true,motivo_retiro=$2 WHERE id=$1 AND NOT retirado RETURNING id,titulo',
          [id, d.motivo],
        )
      ).rows[0];
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Aviso no encontrado o ya retirado.');
      await audit(c, user, null, 'aviso.retirado', row, { motivo: d.motivo });
    });
    res.status(204).end();
  });

  router.get('/programaciones', async (req, res) => {
    const fecha =
      day.optional().parse(req.query.fecha) ??
      new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
    const rows = (
      await pool.query(
        `SELECT g.id,g.ruta_codigo AS ruta,r.nombre AS "rutaNombre",r.color,g.servicio,g.nombre,g.dias,
                to_char(g.hora_inicio,'HH24:MI') AS "horaInicio",to_char(g.hora_fin,'HH24:MI') AS "horaFin",g.turno,
                g.sectores,g.vehiculo,g.vehiculo_placa AS "vehiculoPlaca",g.operador,
                bagua_master.programacion_suspendida(g.id,$1::date) AS suspendida,
                (SELECT count(*)::int FROM bagua_master.ruta_punto_control pc WHERE pc.programacion_id=g.id) AS puntos,
                (SELECT coalesce(json_agg(json_build_object('id',c.id,'motivo',c.motivo,'desde',c.desde,'hasta',c.hasta,'creadoEn',c.creado_en,
                    'anterior',c.anterior,'nuevo',CASE WHEN c.revisar_vigencia THEN c.nuevo || jsonb_build_object('horaInicio',c.nuevo->>'hora_inicio','horaFin',c.nuevo->>'hora_fin') ELSE c.nuevo END,'usuario',u.nombre) ORDER BY c.creado_en DESC),'[]')
                   FROM bagua_master.ruta_programacion_cambio c LEFT JOIN gestion.usuario u ON u.id=c.usuario_id
                  WHERE c.programacion_id=g.id) AS cambios
         FROM bagua_master.programacion_en($1::date) g JOIN bagua_master.ruta r ON r.codigo=g.ruta_codigo
         ORDER BY r.orden,g.servicio,g.id`,
        [fecha],
      )
    ).rows;
    res.json({ items: rows });
  });

  router.get('/programaciones/proxima', async (req, res) => {
    const servicio = z.enum(['organicos', 'reciclables']).parse(req.query.servicio);
    const next = await pool.query(
      `SELECT g.id,g.ruta_codigo AS ruta,g.sectores,d.fecha::date::text AS fecha,
              to_char(g.hora_inicio,'HH24:MI') AS "horaInicio",
              to_char(g.hora_fin,'HH24:MI') AS "horaFin"
       FROM generate_series((now() AT TIME ZONE 'America/Lima')::date,
                            (now() AT TIME ZONE 'America/Lima')::date + 14, interval '1 day') d(fecha)
       CROSS JOIN LATERAL bagua_master.programacion_en(d.fecha::date) g
       WHERE g.servicio=$1 AND extract(isodow FROM d.fecha)::smallint=ANY(g.dias)
         AND NOT bagua_master.programacion_suspendida(g.id,d.fecha::date)
         AND (d.fecha::date > (now() AT TIME ZONE 'America/Lima')::date
           OR g.hora_fin <= g.hora_inicio OR g.hora_fin > (now() AT TIME ZONE 'America/Lima')::time)
       ORDER BY d.fecha,g.hora_inicio,g.id LIMIT 1`,
      [servicio],
    );
    res.json({ jornada: next.rows[0] ?? null });
  });

  router.post('/programaciones', auth.write, async (req, res) => {
    const d = z
      .object({
        clave: z.uuid(),
        ruta: z.string().trim().min(1).max(40),
        servicio: z.enum(['convencional', 'reciclables', 'organicos']),
        dias: weekDays,
        horaInicio: hhmm,
        horaFin: hhmm,
        sectores: z.array(z.string().trim().min(2).max(60)).max(20).default([]),
        motivo: z.string().trim().min(5).max(300),
      })
      .strict()
      .refine((v) => validShift(v.horaInicio, v.horaFin), {
        path: ['horaFin'],
        message: 'Selecciona una hora de fin posterior al inicio o medianoche.',
      })
      .parse(req.body);
    const id = `mvp-${d.clave}`;
    const user = res.locals.user as User;
    const result = await transaction(pool, async (c) => {
      const route = await c.query(
        'SELECT nombre FROM bagua_master.ruta WHERE codigo=$1 FOR UPDATE',
        [d.ruta],
      );
      if (!route.rowCount) throw new AppError(404, 'NOT_FOUND', 'La ruta documentada no existe.');
      const previous = await c.query('SELECT id FROM bagua_master.ruta_programacion WHERE id=$1', [
        id,
      ]);
      if (previous.rowCount) return { id, repetida: true };
      const overlap = await c.query(
        `SELECT 1 FROM bagua_master.programacion_en((now() AT TIME ZONE 'America/Lima')::date) g
         WHERE g.ruta_codigo=$1 AND g.servicio=$2 AND g.dias && $3::smallint[]
           AND g.hora_inicio < CASE WHEN $5::time='00:00'::time THEN '24:00'::time ELSE $5::time END
           AND $4::time < CASE WHEN g.hora_fin='00:00'::time THEN '24:00'::time ELSE g.hora_fin END
         LIMIT 1`,
        [d.ruta, d.servicio, d.dias, d.horaInicio, d.horaFin],
      );
      if (overlap.rowCount)
        throw new AppError(
          409,
          'SCHEDULE_OVERLAP',
          'Ya existe un turno de esta modalidad en uno de los días y horas seleccionados.',
        );
      await c.query(
        `INSERT INTO bagua_master.ruta_programacion(id,ruta_codigo,servicio,nombre,dias,hora_inicio,hora_fin,turno,sectores,vigente_desde)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,(now() AT TIME ZONE 'America/Lima')::date)`,
        [
          id,
          d.ruta,
          d.servicio,
          `${route.rows[0].nombre} · ${serviceName[d.servicio]}`,
          d.dias,
          d.horaInicio,
          d.horaFin,
          d.horaInicio < '12:00' ? 'mañana' : d.horaInicio < '19:00' ? 'tarde' : 'noche',
          d.sectores,
        ],
      );
      await audit(c, user, null, 'programacion.creada', null, { id, ...d });
      return { id, repetida: false };
    });
    res.status(result.repetida ? 200 : 201).json(result);
  });

  router.put('/programaciones/:id', auth.write, async (req, res) => {
    const user = res.locals.user as User;
    const id = z.string().trim().min(2).max(40).parse(req.params.id);
    const d = scheduleChange.parse(req.body);
    const row = await transaction(pool, async (c) => {
      const target = await c.query(
        'SELECT id FROM bagua_master.ruta_programacion WHERE id=$1 AND vigente FOR UPDATE',
        [id],
      );
      if (!target.rowCount) throw new AppError(404, 'NOT_FOUND', 'Programación no encontrada.');
      const before = (
        await c.query(
          `SELECT id,nombre,dias,to_char(hora_inicio,'HH24:MI') AS "horaInicio",
                  to_char(hora_fin,'HH24:MI') AS "horaFin",vehiculo,operador,sectores
           FROM bagua_master.programacion_en($2::date) WHERE id=$1`,
          [id, d.desde],
        )
      ).rows[0];
      if (!before)
        throw new AppError(
          400,
          'BEFORE_SCHEDULE',
          'La fecha elegida es anterior al alta de la programación.',
        );
      const overlapping =
        d.hasta &&
        (
          await c.query(
            `SELECT 1 FROM bagua_master.ruta_programacion_cambio
         WHERE programacion_id=$1 AND revisar_vigencia AND hasta IS NOT NULL
           AND desde<=$3::date AND hasta>=$2::date LIMIT 1`,
            [id, d.desde, d.hasta],
          )
        ).rowCount;
      if (overlapping)
        throw new AppError(
          409,
          'SCHEDULE_OVERLAP',
          'Ya existe un cambio excepcional en esas fechas.',
        );
      const after = {
        dias: d.dias,
        hora_inicio: d.horaInicio,
        hora_fin: d.horaFin,
        turno: d.horaInicio < '12:00' ? 'mañana' : d.horaInicio < '19:00' ? 'tarde' : 'noche',
        vehiculo: d.vehiculo,
        vehiculo_placa: d.vehiculoPlaca,
        operador: d.operador,
        sectores: d.sectores,
      };
      let avisoId: string | null = null;
      if (d.aviso) {
        const end = new Date(`${d.desde}T12:00:00Z`);
        end.setUTCDate(end.getUTCDate() + 21);
        avisoId = (
          await c.query(
            `INSERT INTO bagua_master.aviso_servicio(tipo,titulo,mensaje,programaciones,desde,hasta,publicado_por)
             VALUES('cambio_horario',$1,$2,$3,$4,$5,$6) RETURNING id`,
            [
              d.aviso.titulo,
              d.aviso.mensaje,
              [id],
              d.desde,
              d.hasta ?? end.toISOString().slice(0, 10),
              user.id,
            ],
          )
        ).rows[0].id;
      }
      await c.query(
        `INSERT INTO bagua_master.ruta_programacion_cambio(programacion_id,anterior,nuevo,motivo,desde,aviso_id,usuario_id,hasta,revisar_vigencia)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,true)`,
        [id, before, after, d.motivo, d.desde, avisoId, user.id, d.hasta],
      );
      await audit(c, user, null, 'programacion.cambiada', before, { ...after, motivo: d.motivo });
      return { ...after, avisoId };
    });
    res.json(row);
  });

  return router;
}
