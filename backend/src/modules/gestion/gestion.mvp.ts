import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { csvCell } from './gestion.csv.js';
import { SELECTIVE } from './gestion.operacion.js';
import { AppError } from '../../shared/app-error.js';
import { audit, transaction } from './gestion.repository.js';
import type { User } from './gestion.schema.js';

const program = z.enum(['organicos', 'reciclables']);
const resultsQuery = z
  .object({
    servicio: program,
    desde: z.iso.date(),
    hasta: z.iso.date(),
    sector: z.string().trim().max(120).optional(),
    detalle: z
      .enum([
        'visitas',
        'entrego',
        'no_entrego',
        'ausente',
        'inscritos',
        'participaron',
        'sin-entrega',
      ])
      .optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    formato: z.literal('csv').optional(),
  })
  .strict()
  .refine((v) => v.desde <= v.hasta, {
    path: ['hasta'],
    message: 'El fin debe ser igual o posterior al inicio.',
  });

// Las dos poblaciones usan la misma fuente y el mismo filtro territorial. Un participante
// inscrito al cierre puede tener varias visitas, o ninguna, durante el intervalo.
const population = `
  WITH ambito AS (
    SELECT a.id,a.codigo_padron AS "codigoPadron",p.id AS "predioId",p.codigo,p.direccion,
           coalesce(nullif(a.zona,''),nullif(p.sector,''),'Sin sector') AS sector,
           a.desde,a.hasta,p.archivado
    FROM gestion.participacion a JOIN gestion.predio p ON p.id=a.predio_id
    JOIN gestion.servicio s ON s.id=a.servicio_id WHERE s.codigo=ANY($1::text[])
  ), inscritos AS (
    SELECT a.* FROM ambito a
    WHERE a.desde<=$3::date AND (a.hasta IS NULL OR a.hasta>=$3::date)
      AND ($4::text IS NULL OR a.sector=$4)
      AND NOT coalesce(
        (SELECT h.accion='predio.archivado' FROM gestion.historial h
         WHERE h.predio_id=a."predioId" AND h.accion IN ('predio.archivado','predio.restaurado')
           AND h.creado_en<(($3::date+1)::timestamp AT TIME ZONE 'America/Lima')
         ORDER BY h.creado_en DESC,h.id DESC LIMIT 1),
        (SELECT h.accion='predio.restaurado' FROM gestion.historial h
         WHERE h.predio_id=a."predioId" AND h.accion IN ('predio.archivado','predio.restaurado')
         ORDER BY h.creado_en,h.id LIMIT 1),
        a.archivado)
  ), visitas AS (
    SELECT a.*,v.id AS visita,v.fecha,v.resultado
    FROM ambito a JOIN gestion.visita v ON v.participacion_id=a.id
    WHERE NOT v.anulada AND v.fecha BETWEEN $2::date AND $3::date
      AND ($4::text IS NULL OR a.sector=$4)
  ), participantes AS (
    SELECT a.*, EXISTS(SELECT 1 FROM visitas v WHERE v.id=a.id AND v.resultado='entrego') AS entrego
    FROM inscritos a
  )
`;

export function createMvpRouter(pool: Pool) {
  const router = Router();
  const note = z.string().trim().min(5).max(400);
  router.post('/campo/revisiones', async (req, res) => {
    const user = res.locals.user as User;
    if (user.rol === 'consulta') throw new AppError(403, 'FORBIDDEN', 'Tu cuenta es de consulta.');
    const data = z
      .object({
        participacionId: z.uuid(),
        tema: z.enum(['persona', 'direccion', 'ubicacion']),
        detalle: note,
      })
      .strict()
      .parse(req.body);
    const result = await transaction(pool, async (client) => {
      const created = await client.query(
        `INSERT INTO gestion.revision_campo(participacion_id,tema,detalle,registrado_por)
         SELECT a.id,$2,$3,$4 FROM gestion.participacion a JOIN gestion.predio p ON p.id=a.predio_id
         WHERE a.id=$1 AND NOT p.archivado RETURNING id`,
        [data.participacionId, data.tema, data.detalle, user.id],
      );
      if (!created.rowCount)
        throw new AppError(404, 'NOT_FOUND', 'Participante activo no encontrado.');
      const id = created.rows[0].id;
      const property = await client.query(
        'SELECT predio_id FROM gestion.participacion WHERE id=$1',
        [data.participacionId],
      );
      await audit(client, user, property.rows[0].predio_id, 'campo.revision_registrada', null, {
        id,
        tema: data.tema,
      });
      return { id };
    });
    res.status(201).json(result);
  });
  router.get('/campo/revisiones', async (_req, res) => {
    if ((res.locals.user as User).rol === 'consulta')
      throw new AppError(403, 'FORBIDDEN', 'Tu cuenta no revisa el padrón.');
    const findings = await pool.query(
      `SELECT r.id,r.tema,r.detalle,r.registrado_en AS fecha,u.nombre AS responsable,
              p.id AS "predioId",p.direccion,p.codigo
       FROM gestion.revision_campo r JOIN gestion.usuario u ON u.id=r.registrado_por
       JOIN gestion.participacion a ON a.id=r.participacion_id JOIN gestion.predio p ON p.id=a.predio_id
       WHERE r.resuelto_en IS NULL ORDER BY r.registrado_en DESC,r.id LIMIT 100`,
    );
    res.json({ items: findings.rows });
  });
  router.post('/campo/revisiones/:id/resolver', async (req, res) => {
    const user = res.locals.user as User;
    if (user.rol === 'consulta') throw new AppError(403, 'FORBIDDEN', 'Tu cuenta es de consulta.');
    const id = z.uuid().parse(req.params.id);
    const { resolucion } = z.object({ resolucion: note }).strict().parse(req.body);
    await transaction(pool, async (client) => {
      const updated = await client.query(
        `UPDATE gestion.revision_campo r SET resuelto_en=now(),resuelto_por=$2,resolucion=$3
         FROM gestion.participacion a WHERE r.id=$1 AND r.resuelto_en IS NULL
           AND a.id=r.participacion_id RETURNING a.predio_id`,
        [id, user.id, resolucion],
      );
      if (!updated.rowCount)
        throw new AppError(409, 'REVIEW_CLOSED', 'La revisión ya fue resuelta o no existe.');
      await audit(client, user, updated.rows[0].predio_id, 'campo.revision_resuelta', null, { id });
    });
    res.status(204).end();
  });
  router.get('/empadronamiento/predios', async (req, res) => {
    const q = z
      .object({
        q: z.string().trim().min(4).max(120).optional(),
        edificio: z.string().max(100).optional(),
      })
      .strict()
      .refine((v) => Boolean(v.q) !== Boolean(v.edificio))
      .parse(req.query);
    const found = await pool.query(
      `SELECT p.id,p.codigo,p.direccion FROM gestion.predio p
       WHERE NOT p.archivado AND (($1::text IS NOT NULL AND (
         lower(p.codigo)=lower($1) OR position(lower($1) in lower(p.direccion))>0))
       OR ($2::text IS NOT NULL AND EXISTS (SELECT 1 FROM gestion.vinculo_espacial v
           WHERE v.predio_id=p.id AND v.edificio_id=$2 AND v.estado='confirmado')))
       ORDER BY (lower(p.codigo)=lower($1)) DESC,p.direccion,p.id LIMIT 10`,
      [q.q ?? null, q.edificio ?? null],
    );
    res.json({ items: found.rows });
  });
  router.get('/participantes', async (req, res) => {
    const personal = (res.locals.user as User).rol !== 'consulta';
    const q = z
      .object({ servicio: program, q: z.string().trim().max(120).default('') })
      .strict()
      .parse(req.query);
    const data = await pool.query(
      `SELECT a.id,p.id AS "predioId",a.codigo_padron AS codigo,p.direccion,coalesce(a.zona,p.sector) AS sector,
              a.desde::text,a.hasta::text,r.nombre AS representante,ultima.visita AS "ultimaVisita"
       FROM gestion.participacion a JOIN gestion.servicio s ON s.id=a.servicio_id
       JOIN gestion.predio p ON p.id=a.predio_id AND NOT p.archivado
       LEFT JOIN gestion.persona r ON $3::boolean AND r.id=a.representante_id
       LEFT JOIN LATERAL (
         SELECT json_build_object('fecha',v.fecha::text,'resultado',v.resultado) AS visita
         FROM gestion.visita v WHERE v.participacion_id=a.id AND NOT v.anulada
         ORDER BY v.fecha DESC,v.id LIMIT 1
       ) ultima ON true
       WHERE s.codigo=ANY($1::text[]) AND s.activo
         AND a.desde<=(now() AT TIME ZONE 'America/Lima')::date
         AND (a.hasta IS NULL OR a.hasta>=(now() AT TIME ZONE 'America/Lima')::date)
         AND ($2='' OR position(lower($2) in lower(concat_ws(' ',a.codigo_padron,p.codigo,p.direccion,a.zona,p.sector,r.nombre)))>0)
       ORDER BY p.direccion,a.id LIMIT 100`,
      [SELECTIVE[q.servicio].codes, q.q, personal],
    );
    res.json({ items: data.rows });
  });
  router.put('/participantes/:id', async (req, res) => {
    const user = res.locals.user as User;
    if (user.rol === 'consulta' || user.rol === 'operario')
      throw new AppError(403, 'FORBIDDEN', 'Solo el personal de oficina actualiza el padrón.');
    const id = z.uuid().parse(req.params.id);
    const fields = z
      .object({
        zona: z.string().trim().min(1).max(120).nullable(),
        habitantes: z.number().int().min(1).max(60).nullable(),
      })
      .strict();
    const { servicio, antes, cambios } = z
      .object({ servicio: program, antes: fields, cambios: fields })
      .strict()
      .parse(req.body);
    const result = await transaction(pool, async (client) => {
      const existing = (
        await client.query(
          `SELECT a.id,a.predio_id,a.zona,a.habitantes,a.tipo_generador,p.archivado,
                a.desde<=(now() AT TIME ZONE 'America/Lima')::date
                  AND (a.hasta IS NULL OR a.hasta>=(now() AT TIME ZONE 'America/Lima')::date) AS vigente
         FROM gestion.participacion a
         JOIN gestion.predio p ON p.id=a.predio_id
         JOIN gestion.servicio s ON s.id=a.servicio_id AND s.activo
         WHERE a.id=$1 AND s.codigo=ANY($2::text[]) FOR UPDATE OF a FOR SHARE OF p`,
          [id, SELECTIVE[servicio].codes],
        )
      ).rows[0];
      if (!existing)
        throw new AppError(404, 'NOT_FOUND', 'No se encontró la inscripción en el programa.');
      if (existing.archivado || !existing.vigente)
        throw new AppError(409, 'PARTICIPATION_INACTIVE', 'La inscripción ya no está vigente.');
      const before = { zona: existing.zona, habitantes: existing.habitantes };
      if (before.zona !== antes.zona || before.habitantes !== antes.habitantes)
        throw new AppError(
          409,
          'STALE_PARTICIPATION',
          'La inscripción cambió. Cierra el panel y vuelve a abrirlo.',
        );
      if (existing.tipo_generador !== 'domiciliario' && cambios.habitantes !== before.habitantes)
        throw new AppError(
          400,
          'INVALID_GENERATOR',
          'Solo una vivienda puede registrar habitantes.',
        );
      if (before.zona === cambios.zona && before.habitantes === cambios.habitantes) return { id };
      await client.query('UPDATE gestion.participacion SET zona=$2,habitantes=$3 WHERE id=$1', [
        id,
        cambios.zona,
        cambios.habitantes,
      ]);
      await audit(
        client,
        user,
        existing.predio_id,
        'participacion.actualizada',
        { id, ...before },
        { id, ...cambios },
      );
      return { id };
    });
    res.json(result);
  });
  router.get('/resultados/participacion', async (req, res) => {
    const q = resultsQuery.parse(req.query);
    const args = [SELECTIVE[q.servicio].codes, q.desde, q.hasta, q.sector ?? null];
    if (!q.detalle) {
      const data = await pool.query(
        `${population}
         SELECT (SELECT count(*)::int FROM participantes) AS inscritos,
                (SELECT count(*)::int FROM participantes WHERE entrego) AS participaron,
                count(*)::int AS visitas,
                count(*) FILTER (WHERE resultado='entrego')::int AS entrego,
                count(*) FILTER (WHERE resultado='no_entrego')::int AS "noEntrego",
                count(*) FILTER (WHERE resultado='ausente')::int AS ausente,
                (SELECT sum(e.cantidad)::float8 FROM gestion.entrega e
                   JOIN visitas v ON v.visita=e.visita_id WHERE NOT e.anulada AND e.unidad='kg') AS kg,
                array(SELECT DISTINCT sector FROM ambito ORDER BY sector) AS sectores
           FROM visitas`,
        args,
      );
      return res.json(data.rows[0]);
    }
    const cohort = ['inscritos', 'participaron', 'sin-entrega'].includes(q.detalle);
    const data = await pool.query(
      `${population}
       ${
         cohort
           ? `SELECT id,"predioId",codigo,"codigoPadron",direccion,sector,NULL::text AS fecha,
                   CASE WHEN entrego THEN 'entrego' ELSE NULL END AS resultado
              FROM participantes WHERE $5='inscritos' OR entrego=($5='participaron')
              ORDER BY direccion,id`
           : `SELECT visita AS id,"predioId",codigo,"codigoPadron",direccion,sector,fecha::text,resultado
              FROM visitas WHERE $5='visitas' OR resultado=$5 ORDER BY fecha DESC,direccion,visita`
       }
       LIMIT $6 OFFSET $7`,
      [...args, q.detalle, q.formato ? 100001 : 51, q.formato ? 0 : (q.page - 1) * 50],
    );
    if (q.formato) {
      if (data.rows.length > 100000)
        return res
          .status(400)
          .json({ error: { message: 'Reduce el periodo o elige un sector para exportar.' } });
      const header = [
        'Código predio',
        'Código padrón',
        'Dirección',
        'Sector',
        'Fecha',
        'Resultado',
      ];
      const rows = data.rows.map((r) => [
        r.codigo,
        r.codigoPadron,
        r.direccion,
        r.sector,
        r.fecha,
        r.resultado,
      ]);
      res.attachment('bagua-participacion.csv').type('text/csv');
      return res.send(
        '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n'),
      );
    }
    res.json({ items: data.rows.slice(0, 50), siguiente: data.rows.length > 50 });
  });
  return router;
}
