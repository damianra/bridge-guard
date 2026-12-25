import { Router } from 'express';
import { poolLog } from '../config/db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { log } from '../utils/logger.js';

const router = Router();

// Aggregate audit metrics — ADMIN only: no prompt content is exposed,
// but the aggregates themselves reflect the whole organization's usage.
router.use(requireAuth, requireRole('ADMIN'));

router.get('/', async (_req, res) => {
  try {
    const { rows } = await poolLog.query(`
      SELECT
        COUNT(*)::int                                          AS total,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int
                                                                 AS ultimos_7_dias,
        COUNT(*) FILTER (WHERE classification = 'VERDE')::int    AS verde,
        COUNT(*) FILTER (WHERE classification = 'AMARILLO')::int AS amarillo,
        COUNT(*) FILTER (WHERE classification = 'ROJO')::int     AS rojo,
        COUNT(*) FILTER (WHERE classification = 'BLOQUEADO')::int AS bloqueado,
        COUNT(*) FILTER (WHERE ruta = 'NUBE')::int               AS ruta_nube,
        COUNT(*) FILTER (WHERE ruta = 'LOCAL')::int              AS ruta_local,
        COUNT(*) FILTER (WHERE modo_offline)::int                AS offline,
        COUNT(*) FILTER (WHERE total_protected > 0)::int         AS con_datos_protegidos,
        COUNT(*) FILTER (WHERE motivo_clasificacion LIKE 'Fallback%')::int
                                                                 AS fallbacks_clasificador,
        COUNT(*) FILTER (WHERE (detalles_proteccion->>'posible_fuga')::boolean IS TRUE)::int
                                                                 AS posibles_fugas,
        COUNT(*) FILTER (WHERE (detalles_proteccion->>'es_simulado')::boolean IS TRUE)::int
                                                                 AS respuestas_simuladas,
        COUNT(*) FILTER (WHERE (detalles_proteccion->>'es_fallback')::boolean IS TRUE)::int
                                                                 AS fallbacks_respuesta,
        COALESCE(ROUND(AVG(tiempo_total_ms) FILTER (WHERE ruta = 'NUBE')), 0)::int  AS avg_ms_nube,
        COALESCE(ROUND(AVG(tiempo_total_ms) FILTER (WHERE ruta = 'LOCAL')), 0)::int AS avg_ms_local
      FROM consultas_log
    `);
    const m = rows[0];
    res.json({
      total: m.total,
      ultimos_7_dias: m.ultimos_7_dias,
      clasificacion: {
        VERDE: m.verde,
        AMARILLO: m.amarillo,
        ROJO: m.rojo,
        BLOQUEADO: m.bloqueado,
      },
      rutas: { NUBE: m.ruta_nube, LOCAL: m.ruta_local, OFFLINE: m.offline },
      proteccion: {
        con_datos_protegidos: m.con_datos_protegidos,
        pct_con_datos: m.total ? Math.round((m.con_datos_protegidos / m.total) * 100) : 0,
        fallbacks_clasificador: m.fallbacks_clasificador,
        posibles_fugas: m.posibles_fugas,
        respuestas_simuladas: m.respuestas_simuladas,
        fallbacks_respuesta: m.fallbacks_respuesta,
      },
      latencia_ms: { nube_avg: m.avg_ms_nube, local_avg: m.avg_ms_local },
    });
  } catch (err) {
    log.error({ module: 'metrics', err: err.message }, 'error');
    res.status(500).json({ error: 'No se pudieron calcular las métricas' });
  }
});

export default router;
