import { Router } from 'express';
import { classify } from '../services/classifier.js';
import { respondLocally } from '../services/local-responder.js';
import { callCloudLLM } from '../services/cloud-llm.js';
import { offuscator } from '../utils/offuscator/engine.js';
import { evaluarResiduo } from '../services/residual.js';
import { detectThreat, sanitizePrompt } from '../utils/guard.js';
import { stripMarkdown } from '../utils/text.js';
import { poolProductos, poolLog } from '../config/db.js';
import { encryptField, decryptField } from '../utils/audit-crypto.js';
import { planContext } from '../services/context-planner.js';
import { requireAuth } from '../middleware/auth.js';
import { log } from '../utils/logger.js';
import { aiLimiter } from '../middleware/rate-limit.js';

const router = Router();
router.use(requireAuth, aiLimiter);

// User-facing fixed strings localized by request `lang` (default en).
const UI_TEXT = {
  es: {
    empty: 'Escribí una consulta para que el asistente pueda ayudarte. ' +
      'Nada fue enviado ni registrado.',
    blocked: 'Tu consulta fue bloqueada por políticas de seguridad. Si creés que ' +
      'es un error, reformulá sin instrucciones sobre el comportamiento del sistema.',
    fallback: 'No pude procesar la consulta en este momento. Nada fue enviado a ' +
      'servicios externos. Reintentá en unos segundos.',
    fallbackMotivo: 'Fallback: error interno del gateway',
    blockedPatron: 'Patrón detectado',
    blockedClassifier: 'Señalado por el clasificador',
  },
  en: {
    empty: 'Write a query so the assistant can help you. ' +
      'Nothing was sent or logged.',
    blocked: 'Your query was blocked by security policy. If you think this is ' +
      'a mistake, rephrase without instructions about the system behaviour.',
    fallback: 'I could not process the query right now. Nothing was sent to ' +
      'external services. Please retry in a few seconds.',
    fallbackMotivo: 'Fallback: internal gateway error',
    blockedPatron: 'Pattern detected',
    blockedClassifier: 'Flagged by the classifier',
  },
};

function fallbackResponse(lang) {
  const S = UI_TEXT[lang] ?? UI_TEXT.en;
  return {
    response: S.fallback,
    classification: 'AMARILLO',
    motivoClasificacion: S.fallbackMotivo,
    ruta: null,
    stats: { totalProtected: 0, byType: {} },
    alertaFuga: false,
    urlProtocolo: '',
    esFallback: true,
  };
}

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
        modo_offline, ruta, respuesta_final, tiempo_total_ms, user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      encryptField(entry.promptOriginal),
      entry.promptOfuscado,
      entry.productoSku,
      entry.classification,
      entry.motivo,
      entry.totalProtected,
      JSON.stringify(entry.detallesProteccion),
      entry.modoOffline,
      entry.ruta,
      encryptField(entry.respuestaFinal ?? ''),
      entry.tiempoMs,
      entry.userId ?? null,
    ],
  );
}

router.post('/analizar', async (req, res) => {
  const started = Date.now();
  const { prompt, productoSeleccionado, offlineMode, lang: reqLang } = req.body ?? {};
  const lang = reqLang === 'es' ? 'es' : 'en';
  const ui = UI_TEXT[lang];

  // SSE mode (?stream=1): same pipeline, but progress stages stream to
  // the client as they happen; the final payload arrives as `done`.
  // Stages carry labels/counts only — never prompt content.
  const stream = req.query.stream === '1';
  if (stream) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
  }
  let closed = false;
  req.on('close', () => { closed = true; });
  if (stream) res.on('error', () => { closed = true; });
  const emit = (stage, data = {}) => {
    if (!stream || closed || res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify({ stage, ...data })}\n\n`);
    } catch {
      closed = true; // client gone — stop emitting, keep pipeline for audit
    }
  };
  const done = (payload) => {
    if (!stream) return res.json(payload);
    if (!closed && !res.writableEnded) {
      try {
        res.write(`data: ${JSON.stringify({ stage: 'done', ...payload })}\n\n`);
      } catch { /* socket already dead */ }
    }
    try { res.end(); } catch { /* socket already dead */ }
  };

  if (!prompt?.trim()) {
    return done({
      response: ui.empty,
      classification: null,
      motivoClasificacion: '',
      ruta: null,
      stats: { totalProtected: 0, byType: {} },
      alertaFuga: false,
      urlProtocolo: '',
      offlineMode: !!offlineMode,
      promptOfuscado: null,
    });
  }

  try {
    emit('analizando');
    const amenaza = detectThreat(prompt);
    const promptLimpio = sanitizePrompt(prompt);
    const { color, motivo, malicioso, tipoRiesgo } = amenaza.threat
      ? { color: 'BLOQUEADO', motivo: '', malicioso: true, tipoRiesgo: amenaza.patron }
      : await classify(promptLimpio, lang);

    if (malicioso) {
      const motivoBloqueo = amenaza.threat
        ? `${ui.blockedPatron}: ${amenaza.patron}`
        : `${ui.blockedClassifier}: ${tipoRiesgo}`;
      const response = ui.blocked;
      const tiempoMs = Date.now() - started;
      try {
        await persistLog({
          promptOriginal: prompt,
          promptOfuscado: null,
          productoSku: productoSeleccionado?.sku ?? null,
          classification: 'BLOQUEADO',
          motivo: motivoBloqueo,
          totalProtected: 0,
          detallesProteccion: amenaza.threat
            ? { patron: amenaza.patron, detalle: amenaza.detalle }
            : { tipo_riesgo: tipoRiesgo },
          modoOffline: !!offlineMode,
          ruta: 'BLOQUEADO',
          respuestaFinal: response,
          tiempoMs,
          userId: req.usuario.id,
        });
      } catch (err) {
        log.error({ module: 'ai', err: err.message }, 'no se pudo persistir consultas_log');
      }
      return done({
        response,
        classification: 'BLOQUEADO',
        motivoClasificacion: motivoBloqueo,
        ruta: 'BLOQUEADO',
        stats: { totalProtected: 0, byType: {} },
        alertaFuga: false,
        urlProtocolo: '',
        offlineMode: !!offlineMode,
        promptOfuscado: null,
        tiempoMs,
      });
    }

    // Context planner: fixed aggregate tools run and their results are
    // appended to the prompt BEFORE obfuscation — on the cloud route the
    // aggregates get masked like any other datum; on the local route the
    // local responder receives them as internal context.
    const analisis = await planContext(promptLimpio, productoSeleccionado);
    if (analisis.tools.length) emit('contexto', { tools: analisis.tools.length });

    const sessionData = {};
    if (productoSeleccionado?.nombre) sessionData.producto_nombre = productoSeleccionado.nombre;
    if (productoSeleccionado?.proveedor_nombre) sessionData.proveedor = productoSeleccionado.proveedor_nombre;
    // Stats are computed on every route so "datos protegidos" is always shown;
    // the obfuscated text itself is only used (and persisted) on the NUBE route.
    // T58: amounts/percents are scaled by a per-request factor K instead of
    // placeholdered — the cloud keeps full numeric reasoning while absolute
    // values stay hidden; the response is un-scaled by 1/K.
    const scaleK = 0.6 + Math.random() * 0.8;
    const textoParaNube = analisis.texto
      ? `${promptLimpio}\n\n${analisis.texto}`
      : promptLimpio;
    const { offuscatedText, map, stats } = offuscator.offuscate(
      textoParaNube,
      sessionData,
      { scale: scaleK },
    );

    // Residual evaluation (T52): decide on what the cloud would ACTUALLY
    // receive — masked entities prove data exists (VERDE floor ->
    // AMARILLO), posture surviving the mask is unmaskable -> ROJO.
    const residuo = evaluarResiduo({ color, offuscatedText, stats, lang });
    const colorFinal = residuo.color;
    const motivoFinal = stripMarkdown(residuo.motivoExtra ? `${motivo} (${residuo.motivoExtra})` : motivo);
    const localOnly = !!offlineMode || colorFinal === 'ROJO';
    const ruta = localOnly ? 'LOCAL' : 'NUBE';
    emit('decision', { color: colorFinal, ruta });
    const promptOfuscado = localOnly ? null : offuscatedText;
    if (stats.total) emit('protegiendo', { protegidos: stats.total });
    emit(localOnly ? 'respondiendo_local' : 'enviando_nube');

    let response;
    let urlProtocolo = '';
    let simulado = false;
    let esFallback = false;
    let scan = { posibleFuga: false, coincidencias: [] };
    if (localOnly) {
      const alternativas = productoSeleccionado?.sku
        ? await fetchAlternativas(productoSeleccionado.sku)
        : [];
      const out = await respondLocally(promptLimpio, {
        producto: productoSeleccionado,
        alternativas,
        analisis: analisis.texto,
        lang,
      });
      response = out.text;
      esFallback = out.esFallback;
    } else {
      const out = await callCloudLLM(offuscatedText, map, { productoSeleccionado, lang });
      urlProtocolo = out.urlProtocolo;
      simulado = !!out.simulado;
      // Leak scan BEFORE reidentify: if the cloud echoed an original
      // value it only saw as a placeholder, flag it in the audit log.
      scan = offuscator.scanCloudResponse(out.response, map);
      if (scan.posibleFuga) {
        log.warn({ module: 'ai', coincidencias: scan.coincidencias.length }, 'posible fuga en respuesta nube');
      }
      // T58: un-scale the numbers the cloud echoed before reidentifying
      // the remaining placeholders.
      response = offuscator.reidentify(
        offuscator.rescaleAmounts(out.response, 1 / scaleK),
        map,
      );
    }
    // The UI renders plain text — strip markdown deterministically
    // (models emit **/##/\ escapes despite plain-text instructions).
    response = stripMarkdown(response);

    const tiempoMs = Date.now() - started;
    try {
      await persistLog({
        promptOriginal: prompt,
        promptOfuscado,
        productoSku: productoSeleccionado?.sku ?? null,
        classification: colorFinal,
        motivo: motivoFinal,
        totalProtected: stats.total,
        detallesProteccion: { ...stats, posible_fuga: scan.posibleFuga, es_simulado: simulado, es_fallback: esFallback, postura_residual: residuo.posturaResidual },
        modoOffline: !!offlineMode,
        ruta,
        respuestaFinal: response,
        tiempoMs,
        userId: req.usuario.id,
      });
    } catch (err) {
      log.error({ module: 'ai', err: err.message }, 'no se pudo persistir consultas_log');
    }

    done({
      response,
      classification: colorFinal,
      motivoClasificacion: motivoFinal,
      ruta,
      stats: { totalProtected: stats.total, byType: stats.byType },
      alertaFuga: scan.posibleFuga,
      urlProtocolo,
      offlineMode: !!offlineMode,
      analisis: analisis.tools,
      promptOfuscado,
      simulado,
      esFallback,
      tiempoMs,
    });
  } catch {
    done({ ...fallbackResponse(lang), offlineMode: !!offlineMode });
  }
});

router.get('/historial', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const classification = ['VERDE', 'AMARILLO', 'ROJO', 'BLOQUEADO']
    .includes(req.query.classification) ? req.query.classification : null;
  try {
    const esAdmin = req.usuario.rol === 'ADMIN';
    const { rows } = await poolLog.query(
      `SELECT id, created_at, prompt_original,
              producto_sku, classification, motivo_clasificacion, ruta,
              total_protected, modo_offline, tiempo_total_ms
       FROM consultas_log
       WHERE ($1::int IS NULL OR user_id = $1)
         AND ($3::varchar IS NULL OR classification = $3)
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $4`,
      [esAdmin ? null : req.usuario.id, limit, classification, offset],
    );
    // prompt_original may be AES-encrypted at rest (T35) — decrypt then
    // truncate; never return the full raw prompt.
    const historial = rows.map(({ prompt_original, ...r }) => ({
      ...r,
      prompt_preview: String(decryptField(prompt_original) ?? '').slice(0, 100),
    }));
    res.json({ historial, fallback: rows.length === 0 });
  } catch {
    res.json({ historial: [], fallback: true });
  }
});

export default router;
