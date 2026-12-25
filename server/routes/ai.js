import { Router } from 'express';
import { classify } from '../services/classifier.js';
import { respondLocally } from '../services/local-responder.js';
import { callCloudLLM } from '../services/cloud-llm.js';
import { offuscator } from '../utils/offuscator/engine.js';
import { poolProductos, poolLog } from '../config/db.js';

const router = Router();

const FALLBACK_RESPONSE = {
  response:
    'No pude procesar la consulta en este momento. Nada fue enviado a ' +
    'servicios externos. Reintentá en unos segundos.',
  classification: 'AMARILLO',
  motivoClasificacion: 'Fallback: error interno del gateway',
  ruta: 'LOCAL',
  stats: { totalProtected: 0, byType: {} },
  urlProtocolo: '',
};

async function fetchAlternativas(sku) {
  try {
    const { rows } = await poolProductos.query(
      `SELECT prov.nombre AS proveedor_nombre, pp.costo_unitario, pp.lead_dias
       FROM producto_proveedor pp
       JOIN proveedores prov ON prov.id = pp.proveedor_id
       JOIN productos p ON p.id = pp.producto_id
       WHERE p.sku = $1 AND pp.activo = 1 AND pp.es_principal = 0
       ORDER BY pp.costo_unitario ASC`,
      [sku],
    );
    return rows;
  } catch {
    return [];
  }
}

async function persistLog(entry) {
  await poolLog.query(
    `INSERT INTO consultas_log
       (prompt_original, prompt_ofuscado, producto_sku, classification,
        motivo_clasificacion, total_protected, detalles_proteccion,
        modo_offline, ruta, respuesta_final, tiempo_total_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      entry.promptOriginal,
      entry.promptOfuscado,
      entry.productoSku,
      entry.classification,
      entry.motivo,
      entry.totalProtected,
      JSON.stringify(entry.detallesProteccion),
      entry.modoOffline,
      entry.ruta,
      entry.respuestaFinal,
      entry.tiempoMs,
    ],
  );
}

router.post('/analizar', async (req, res) => {
  const started = Date.now();
  const { prompt, productoSeleccionado, offlineMode } = req.body ?? {};

  if (!prompt?.trim()) {
    return res.json({
      response:
        'Escribí una consulta para que el asistente pueda ayudarte. ' +
        'Nada fue enviado ni registrado.',
      classification: null,
      motivoClasificacion: '',
      ruta: null,
      stats: { totalProtected: 0, byType: {} },
      urlProtocolo: '',
      offlineMode: !!offlineMode,
    });
  }

  try {
    const { color, motivo } = await classify(prompt);
    const localOnly = !!offlineMode || color === 'ROJO';
    const ruta = localOnly ? 'LOCAL' : 'NUBE';

    const sessionData = {};
    if (productoSeleccionado?.nombre) sessionData.producto_nombre = productoSeleccionado.nombre;
    if (productoSeleccionado?.proveedor_nombre) sessionData.proveedor = productoSeleccionado.proveedor_nombre;
    // Stats are computed on every route so "datos protegidos" is always shown;
    // the obfuscated text itself is only used (and persisted) on the NUBE route.
    const { offuscatedText, map, stats } = offuscator.offuscate(prompt, sessionData);
    const promptOfuscado = localOnly ? null : offuscatedText;

    let response;
    let urlProtocolo = '';
    if (localOnly) {
      const alternativas = productoSeleccionado?.sku
        ? await fetchAlternativas(productoSeleccionado.sku)
        : [];
      response = await respondLocally(prompt, { producto: productoSeleccionado, alternativas });
    } else {
      const out = await callCloudLLM(offuscatedText, map, { productoSeleccionado });
      urlProtocolo = out.urlProtocolo;
      response = offuscator.reidentify(out.response, map);
    }

    const tiempoMs = Date.now() - started;
    try {
      await persistLog({
        promptOriginal: prompt,
        promptOfuscado,
        productoSku: productoSeleccionado?.sku ?? null,
        classification: color,
        motivo,
        totalProtected: stats.total,
        detallesProteccion: stats,
        modoOffline: !!offlineMode,
        ruta,
        respuestaFinal: response,
        tiempoMs,
      });
    } catch (err) {
      console.error('[ai] no se pudo persistir consultas_log:', err.message);
    }

    res.json({
      response,
      classification: color,
      motivoClasificacion: motivo,
      ruta,
      stats: { totalProtected: stats.total, byType: stats.byType },
      urlProtocolo,
      offlineMode: !!offlineMode,
      tiempoMs,
    });
  } catch {
    res.json({ ...FALLBACK_RESPONSE, offlineMode: !!offlineMode });
  }
});

router.get('/historial', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  try {
    const { rows } = await poolLog.query(
      `SELECT id, created_at, LEFT(prompt_original, 100) AS prompt_preview,
              producto_sku, classification, motivo_clasificacion, ruta,
              total_protected, modo_offline, tiempo_total_ms
       FROM consultas_log
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit],
    );
    res.json({ historial: rows, fallback: rows.length === 0 });
  } catch {
    res.json({ historial: [], fallback: true });
  }
});

export default router;
