import { generate } from './ollama.js';

const FALLBACK_RESPONSE =
  'La consulta fue clasificada como interna y no se envió a servicios externos, ' +
  'pero el modelo local no está disponible en este momento. Reintentá en unos segundos.';

function buildContextBlock(contexto = {}) {
  const lines = [];
  const p = contexto.producto;
  if (p) {
    lines.push(
      `Producto en contexto: ${p.sku ?? '?'} — ${p.nombre ?? '?'}` +
      ` (precio venta: $${p.precio_venta ?? '?'}, costo: $${p.costo_unitario ?? '?'},` +
      ` proveedor principal: ${p.proveedor_nombre ?? '?'})`,
    );
  }
  for (const alt of contexto.alternativas ?? []) {
    lines.push(
      `Proveedor alternativo: ${alt.proveedor_nombre} — costo $${alt.costo_unitario}` +
      (alt.lead_dias ? `, entrega ${alt.lead_dias} días` : ''),
    );
  }
  if (contexto.analisis) lines.push(contexto.analisis);
  return lines.length ? lines.join('\n') : '(sin datos internos cargados)';
}

export async function respondLocally(originalText, contexto = {}) {
  const prompt = `Sos el asistente interno de compras de la empresa. Respondé en
español, de forma breve y concreta (máximo 5 oraciones). Priorizá los datos
internos provistos abajo siempre que guarden relación con la consulta — nombrá
proveedores y costos reales cuando los tengas. Si la consulta es genérica y los
datos no aplican, respondé igualmente con tu conocimiento (nunca digas que no
hay datos).

Datos internos:
${buildContextBlock(contexto)}

Consulta del usuario:
"""
${originalText}
"""`;

  try {
    const raw = await generate(prompt);
    const response = raw.trim();
    return { text: response || FALLBACK_RESPONSE, esFallback: !response };
  } catch {
    return { text: FALLBACK_RESPONSE, esFallback: true };
  }
}
