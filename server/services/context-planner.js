// Context planner — picks which analysis tools to run based on the
// prompt, executes them and formats the aggregates as context text.
// Local route: the text goes into respondLocally's contexto.analisis.
// Cloud route: it is appended to the prompt BEFORE obfuscation, so
// supplier names / $ amounts / % / SKUs get masked like the rest.
// Amounts are always rendered "$1.485,84" and percents "92%" so the
// obfuscator's MONTO/MARGEN patterns catch them.
import { runTool } from './analysis.js';
import { offuscator } from '../utils/offuscator/engine.js';

const MAX_TOOLS = 2;

const money = (n) =>
  n == null ? 's/d' : `$${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;

const pct = (n) => (n == null ? 's/d' : `${Math.round(Number(n))}%`);

const fecha = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '?');

// Product names are emitted as-is: they are shelf-visible data (what a
// customer sees), not confidential — costs, margins and suppliers are
// the masked fields.

// Compact per-tool formatters → text the LLM can read directly.
const FORMATTERS = {
  ventasPorProducto: (r) => {
    if (r.error) return r.error;
    const canales = r.canales.map((c) => `${c.canal}: ${c.unidades}`).join(', ');
    return `Ventas de ${r.producto.sku} (${r.producto.nombre}): ` +
      `${r.resumen.unidades_total} unidades en ${r.resumen.registros} registros ` +
      `(${fecha(r.resumen.fecha_desde)}→${fecha(r.resumen.fecha_hasta)}). Por canal: ${canales}.`;
  },
  topProductos: (r) =>
    r.error ??
    `Top productos por unidades: ${r.top
      .map((p, i) => `${i + 1}. ${p.sku} ${p.nombre} (${p.categoria}) — ${p.unidades}`)
      .join('; ')}.`,
  compararProveedores: (r) => {
    if (r.error) return r.error;
    const lead = (p) => {
      if (p.lead_dias != null) return `${p.lead_dias}d`;
      const { tiempo_entrega_min_dias: min, tiempo_entrega_max_dias: max } = p;
      if (min != null && max != null) return `${min}-${max}d`;
      return p.tiempo_entrega_dias != null ? `${p.tiempo_entrega_dias}d` : 's/d';
    };
    const lista = r.proveedores
      .map(
        (p) =>
          `${p.proveedor}: costo ${money(p.costo_unitario)}, lead ${lead(p)}, ` +
          `confiabilidad ${pct(p.confiabilidad_pct)}, envío ${money(p.costo_envio)}, ` +
          `pedido mín. ${money(p.pedido_minimo_monto)}${p.es_principal ? ' (principal)' : ''}`,
      )
      .join(' | ');
    return `Proveedores de ${r.producto.sku}: ${lista}.`;
  },
  performanceProveedor: (r) => {
    if (r.error) return r.error;
    const p = r.proveedor;
    const o = r.ordenes;
    return `Proveedor ${p.nombre}: confiabilidad ${pct(p.confiabilidad_pct)}, ` +
      `entrega ${p.tiempo_entrega_min_dias}-${p.tiempo_entrega_max_dias}d, ` +
      `envío ${money(p.costo_envio)}, pedido mín. ${money(p.pedido_minimo_monto)}. ` +
      `OCs: ${o.total_ordenes} total (${o.recibidas} recibidas, ` +
      `${o.pendientes} pendientes, ${o.rechazadas} rechazadas), ` +
      `monto acumulado ${money(o.monto_total)}.`;
  },
  ordenesPendientes: (r) => {
    if (r.error) return r.error;
    const lista = r.pendientes
      .slice(0, 15)
      .map(
        (o) =>
          `${o.orden_id} ${o.sku} ×${o.cantidad} ${money(o.monto_total)} ` +
          `a ${o.proveedor} (hace ${o.dias_pendiente}d)`,
      )
      .join('; ');
    const resto = r.pendientes.length > 15 ? `; …y ${r.pendientes.length - 15} más` : '';
    return `OCs pendientes de aprobación (${r.pendientes.length}): ${lista}${resto}.`;
  },
  stockBajo: (r) => {
    if (r.error) return r.error;
    const lista = r.productos
      .slice(0, 15)
      .map((p) => `${p.sku} ${p.nombre} — ${p.stock_actual}/${p.stock_minimo} (${p.estado})`)
      .join('; ');
    const resto = r.productos.length > 15 ? `; …y ${r.productos.length - 15} más` : '';
    return `Productos bajo mínimo (${r.productos.length}): ${lista}${resto}.`;
  },
  preciosCompetencia: (r) => {
    if (r.error) return r.error;
    const lista = r.competencia
      .map((c) => `${c.cadena}: ${money(c.precio)} (lista ${money(c.precio_lista)}, ${fecha(c.fecha_snapshot)})`)
      .join(' | ');
    return `Competencia de ${r.producto.sku}: ${lista}.`;
  },
  // Catalog-level aggregates — the report the LLM narrates for
  // portfolio pricing questions (no SKU). Values already computed.
  comparativaCompetencia: (r) => {
    if (r.error) return r.error;
    const s = r.resumen;
    const item = (i) =>
      `${i.sku} ${i.nombre}: nuestro ${money(i.precio_venta)} vs mercado ` +
      `mín ${money(i.mercado_min)} / prom ${money(i.mercado_avg)} ` +
      `(${i.cadenas} cadenas), ${i.unidades} uds vendidas`;
    const subir = r.oportunidades_subir
      .map(
        (i) =>
          `${item(i)} — margen actual ${i.margen_pct}% → ${i.margen_mercado_pct}% ` +
          `al precio promedio de mercado, ganancia potencial ${money(i.ganancia_potencial)}`,
      )
      .join('; ');
    const presion = r.presion_competitiva
      .map((i) => `${item(i)} — margen ${i.margen_pct ?? 's/d'}%, estamos +${i.presion_pct}% sobre el promedio del mercado`)
      .join('; ');
    return `Posición de precios del catálogo (${s.productos} productos con datos de ` +
      `competencia): índice promedio ${s.indice_promedio} (1.000 = a precio de ` +
      `mercado); ${s.sobre_mercado} sobre mercado, ${s.bajo_mercado} bajo mercado, ` +
      `${s.alineados} alineados. Oportunidades de subir precio/margen ` +
      `(estamos baratos): ${subir || 'ninguna'}. Presión competitiva ` +
      `(estamos caros vs el promedio del mercado): ${presion || 'ninguna'}.`;
  },
  // Computed values + verdict — the LLM relays this report, never
  // recalculates. Verdict = lowest landed cost; suggested qty covers
  // max(EOQ, min-order units, ROP deficit).
  metricasRecompra: (r) => {
    if (r.error) return r.error;
    const p = r.producto;
    const lista = r.proveedores
      .map(
        (m) =>
          `${m.proveedor}: costo ${money(m.costo_unitario)}, landed ${money(m.landed_unitario)}, ` +
          `lead ${m.lead_medio_dias != null ? `~${m.lead_medio_dias}d` : 's/d'}, confiabilidad ${pct(m.confiabilidad_pct)}, ` +
          `EOQ ${m.eoq ?? 's/d'}u, SS ${m.stock_seguridad ?? 's/d'}u, ROP ${m.punto_reposicion ?? 's/d'}u, ` +
          `pedido mín ${m.unidades_min_pedido ?? 's/d'}u (${money(m.pedido_minimo_monto)}), ` +
          `margen ${m.margen_actual_pct != null ? `${m.margen_actual_pct}%` : 's/d'}${m.es_principal ? ' (principal)' : ''}`,
      )
      .join(' | ');
    const veredicto = r.veredicto
      ? ` VEREDICTO (ya calculado): reponer ${r.veredicto.cantidad_sugerida ?? 's/d'}u a ${r.veredicto.proveedor}` +
        ` (faltante para ROP: ${r.veredicto.faltante_para_rop}u).`
      : '';
    return `Métricas de recompra ${p.sku} (${p.nombre}): stock ${p.stock_actual}/${p.stock_minimo}, ` +
      `precio venta ${money(p.precio_venta)}, velocidad ${r.velocidad_diaria} u/día ` +
      `(${r.ventas.unidades} uds/${r.ventas.dias_span}d), cobertura ${r.dias_cobertura ?? 's/d'}d` +
      `${r.ventas_perdidas_diarias != null ? `, ventas perdidas ~${r.ventas_perdidas_diarias} u/día` : ''}. ` +
      `${lista}.${veredicto}`;
  },
};

// Keyword rules — first matched tools win, capped at MAX_TOOLS.
function planTools(prompt, productoSku) {
  const texto = String(prompt ?? '').toLowerCase();
  const sku =
    prompt?.match(/\bMR\d{5}\b/i)?.[0]?.toUpperCase() ?? productoSku ?? null;
  const plan = [];
  const add = (nombre, params = {}) => {
    if (plan.length < MAX_TOOLS && !plan.some((t) => t.nombre === nombre)) {
      plan.push({ nombre, params });
    }
  };

  // Word-boundary match — "andes" inside "si andes por ahí" must not
  // trigger a supplier lookup.
  const provMatch = offuscator.proveedores.find((p) =>
    new RegExp(`(?<![\\p{L}\\p{N}_])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(prompt ?? ''),
  );
  if (provMatch) add('performanceProveedor', { nombre: provMatch });

  if (/top|ranking|m[áa]s vendid|best.?selling/i.test(texto)) add('topProductos', { n: 10 });
  // Computed-metrics tool goes early so it pairs with ventasPorProducto
  // within MAX_TOOLS — it already embeds the supplier comparison.
  if (/recompra|reorden|reabastec|reponer|restock|reorder|replenish/i.test(texto) && sku)
    add('metricasRecompra', { sku });
  if (/ventas?\b|vendid|demanda|sales?\b|demand\b/i.test(texto) && sku) add('ventasPorProducto', { sku });
  if (/proveedor|alternativ|costo|compar|cotiz|supplier|alternat|costs?\b|quote/i.test(texto) && sku)
    add('compararProveedores', { sku });
  if (/stock|faltante|repositor|reposici[óo]n|quiebre|shortage|out.of.stock/i.test(texto)) add('stockBajo');
  if (/\b[óo]rden(es)?\b|\bOC-\d|pendiente|aprobaci[óo]n|aprobar|orders?\b|pending|approv/i.test(texto)) add('ordenesPendientes');
  // Pricing/competition questions: per-SKU when a product is known, the
  // catalog-wide aggregate otherwise — and also alongside a SKU when the
  // ask is portfolio-level (strategy, margins, "artículos").
  const preciosAsk = /competencia|competidor|cadena|competitor|competition|chain|pricing|price|precio|ganancia|profit|margen|margin/i.test(texto);
  if (preciosAsk && sku) add('preciosCompetencia', { sku });
  const portfolioAsk = /estrategia|cat[áa]logo|art[íi]culos?|portfolio|strategy|ganancia|profit|margen|margin/i.test(texto);
  if (preciosAsk && (!sku || portfolioAsk)) add('comparativaCompetencia', { n: 8 });

  return plan;
}

export async function planContext(prompt, productoSeleccionado) {
  const plan = planTools(prompt, productoSeleccionado?.sku);
  if (plan.length === 0) return { tools: [], texto: '' };

  const resultados = await Promise.all(
    plan.map(async ({ nombre, params }) => ({
      nombre,
      texto: FORMATTERS[nombre](await runTool(nombre, params)),
    })),
  );
  return {
    tools: plan.map((t) => t.nombre),
    texto:
      'DATOS INTERNOS (agregados del sistema):\n' +
      resultados.map((r) => `- ${r.texto}`).join('\n'),
  };
}
