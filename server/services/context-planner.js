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
  `$${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;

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
    const lista = r.proveedores
      .map(
        (p) =>
          `${p.proveedor}: costo ${money(p.costo_unitario)}, lead ${p.lead_dias}d, ` +
          `confiabilidad ${p.confiabilidad_pct}%, envío ${money(p.costo_envio)}, ` +
          `pedido mín. ${money(p.pedido_minimo_monto)}${p.es_principal ? ' (principal)' : ''}`,
      )
      .join(' | ');
    return `Proveedores de ${r.producto.sku}: ${lista}.`;
  },
  performanceProveedor: (r) => {
    if (r.error) return r.error;
    const p = r.proveedor;
    const o = r.ordenes;
    return `Proveedor ${p.nombre}: confiabilidad ${p.confiabilidad_pct}%, ` +
      `entrega ${p.tiempo_entrega_min_dias}-${p.tiempo_entrega_max_dias}d, ` +
      `envío ${money(p.costo_envio)}, pedido mín. ${money(p.pedido_minimo_monto)}. ` +
      `OCs: ${o.total_ordenes} total (${o.recibidas} recibidas, ` +
      `${o.pendientes} pendientes, ${o.rechazadas} rechazadas), ` +
      `monto acumulado ${money(o.monto_total)}.`;
  },
  ordenesPendientes: (r) =>
    r.error ??
    `OCs pendientes de aprobación (${r.pendientes.length}): ` +
    r.pendientes
      .map(
        (o) =>
          `${o.orden_id} ${o.sku} ×${o.cantidad} ${money(o.monto_total)} ` +
          `a ${o.proveedor} (hace ${o.dias_pendiente}d)`,
      )
      .join('; ') + '.',
  stockBajo: (r) =>
    r.error ??
    `Productos bajo mínimo (${r.productos.length}): ` +
    r.productos
      .map((p) => `${p.sku} ${p.nombre} — ${p.stock_actual}/${p.stock_minimo} (${p.estado})`)
      .join('; ') + '.',
  preciosCompetencia: (r) => {
    if (r.error) return r.error;
    const lista = r.competencia
      .map((c) => `${c.cadena}: ${money(c.precio)} (lista ${money(c.precio_lista)}, ${fecha(c.fecha_snapshot)})`)
      .join(' | ');
    return `Competencia de ${r.producto.sku}: ${lista}.`;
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

  const provMatch = offuscator.proveedores.find((p) =>
    texto.includes(String(p).toLowerCase()),
  );
  if (provMatch) add('performanceProveedor', { nombre: provMatch });

  if (/top|ranking|m[áa]s vendid|best.?selling/.test(texto)) add('topProductos', { n: 10 });
  if (/venta|vendid|demanda/.test(texto) && sku) add('ventasPorProducto', { sku });
  if (/proveedor|alternativ|costo|compar|cotiz/.test(texto) && sku)
    add('compararProveedores', { sku });
  if (/stock|faltante|repositor|reposici[óo]n|quiebre/.test(texto)) add('stockBajo');
  if (/orden|oc-|pendiente|aprobaci[óo]n|aprobar/.test(texto)) add('ordenesPendientes');
  if (/competencia|competidor|cadena/.test(texto) && sku) add('preciosCompetencia', { sku });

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
