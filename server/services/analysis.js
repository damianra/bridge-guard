// Analysis tools — semantic layer between the LLMs and the DB.
// Every tool is a fixed, parameterized aggregate query: no free SQL
// ever reaches a model. All run on poolProductos (RO), SELECT only,
// internal LIMIT cap, aggregates only — never raw rows.
import { poolProductos } from '../config/db.js';

const MAX_ROWS = 50;
const clamp = (n, def) => Math.min(Math.max(Number(n) || def, 1), MAX_ROWS);

async function productoPorSku(sku) {
  const { rows: [p] } = await poolProductos.query(
    'SELECT id, sku, nombre, categoria, marca, precio_venta, stock_actual, stock_minimo FROM productos WHERE sku = $1',
    [String(sku ?? '').toUpperCase()],
  );
  return p ?? null;
}

async function ventasPorProducto({ sku, desde, hasta }) {
  const producto = await productoPorSku(sku);
  if (!producto) return { error: `producto ${sku} no existe` };
  const { rows: [resumen] } = await poolProductos.query(
    `SELECT count(*)::int AS registros,
            coalesce(sum(v.unidades), 0)::int AS unidades_total,
            min(v.fecha) AS fecha_desde,
            max(v.fecha) AS fecha_hasta
     FROM ventas v WHERE v.producto_id = $1
       AND ($2::date IS NULL OR v.fecha >= $2::date)
       AND ($3::date IS NULL OR v.fecha <= $3::date)`,
    [producto.id, desde ?? null, hasta ?? null],
  );
  const { rows: canales } = await poolProductos.query(
    `SELECT v.canal, coalesce(sum(v.unidades), 0)::int AS unidades
     FROM ventas v WHERE v.producto_id = $1
       AND ($2::date IS NULL OR v.fecha >= $2::date)
       AND ($3::date IS NULL OR v.fecha <= $3::date)
     GROUP BY v.canal ORDER BY unidades DESC`,
    [producto.id, desde ?? null, hasta ?? null],
  );
  return { producto, resumen, canales };
}

async function topProductos({ categoria, n }) {
  const limite = clamp(n, 10);
  const { rows } = await poolProductos.query(
    `SELECT sku, nombre, categoria, unidades_total AS unidades
     FROM v_ventas_producto
     WHERE unidades_total > 0
       AND ($1::text IS NULL OR categoria = $1::text)
     ORDER BY unidades_total DESC
     LIMIT $2`,
    [categoria ?? null, limite],
  );
  return { top: rows, limite };
}

async function compararProveedores({ sku }) {
  const producto = await productoPorSku(sku);
  if (!producto) return { error: `producto ${sku} no existe` };
  const { rows } = await poolProductos.query(
    `SELECT pr.nombre AS proveedor, pp.costo_unitario, pp.lead_dias,
            pp.es_principal,
            pr.confiabilidad_pct, pr.costo_envio, pr.pedido_minimo_monto,
            pr.tiempo_entrega_dias,
            pr.tiempo_entrega_min_dias, pr.tiempo_entrega_max_dias
     FROM producto_proveedor pp
     JOIN proveedores pr ON pr.id = pp.proveedor_id
     WHERE pp.producto_id = $1 AND pp.activo = 1 AND pr.activo = 1
     ORDER BY pp.costo_unitario ASC`,
    [producto.id],
  );
  return { producto, proveedores: rows };
}

async function performanceProveedor({ nombre }) {
  const buscado = String(nombre ?? '').replace(/[%_\\]/g, (m) => `\\${m}`);
  const { rows: [prov] } = await poolProductos.query(
    `SELECT id, nombre, contacto, confiabilidad_pct, tiempo_entrega_dias,
            tiempo_entrega_min_dias, tiempo_entrega_max_dias,
            pedido_minimo_monto, costo_envio, categorias_cubiertas,
            total_ordenes, monto_total, recibidas, pendientes, rechazadas
     FROM v_proveedor_scorecard
     WHERE activo = 1 AND nombre ILIKE $1 ESCAPE '\\' LIMIT 1`,
    [`%${buscado}%`],
  );
  if (!prov) return { error: `proveedor "${nombre}" no encontrado` };
  const { total_ordenes, monto_total, recibidas, pendientes, rechazadas, ...proveedor } = prov;
  return { proveedor, ordenes: { total_ordenes, monto_total, recibidas, pendientes, rechazadas } };
}

async function ordenesPendientes() {
  const { rows } = await poolProductos.query(
    `SELECT oc.orden_id, p.sku, p.nombre AS producto, pr.nombre AS proveedor,
            oc.cantidad, oc.monto_total, oc.requiere_aprobacion,
            oc.fecha_creacion,
            (current_date - oc.fecha_creacion::date)::int AS dias_pendiente
     FROM ordenes_compra oc
     JOIN productos p ON p.id = oc.producto_id
     JOIN proveedores pr ON pr.id = oc.proveedor_id
     WHERE oc.estado = 'PENDIENTE_APROBACION'
     ORDER BY oc.fecha_creacion ASC
     LIMIT $1`,
    [MAX_ROWS],
  );
  return { pendientes: rows };
}

async function stockBajo() {
  const { rows } = await poolProductos.query(
    `SELECT sku, nombre, categoria, estado, stock_actual, stock_minimo
     FROM productos
     WHERE stock_actual <= stock_minimo
     ORDER BY (stock_actual::float / nullif(stock_minimo, 0)) ASC
     LIMIT $1`,
    [MAX_ROWS],
  );
  return { productos: rows };
}

// Deterministic replenishment metrics — the pipeline computes the
// formulas; the answering LLM only writes the report narrative.
// A 3B model cannot do multi-step arithmetic reliably, so velocity,
// EOQ, safety stock, ROP, landed cost and margins are calculated here
// from real columns and injected as computed values.
async function metricasRecompra({ sku }) {
  const producto = await productoPorSku(sku);
  if (!producto) return { error: `producto ${sku} no existe` };

  const { rows: [v] } = await poolProductos.query(
    `SELECT coalesce(sum(unidades),0)::int AS unidades,
            count(*)::int AS registros,
            min(fecha) AS desde, max(fecha) AS hasta,
            greatest(1, (max(fecha) - min(fecha) + 1))::int AS dias_span
     FROM ventas WHERE producto_id = $1`,
    [producto.id],
  );
  const velocidad = v.unidades > 0 ? v.unidades / v.dias_span : 0;

  const { rows: proveedores } = await poolProductos.query(
    `SELECT pr.nombre, pp.costo_unitario, pp.lead_dias,
            pr.confiabilidad_pct, pr.costo_envio, pr.pedido_minimo_monto,
            pr.tiempo_entrega_dias,
            pr.tiempo_entrega_min_dias, pr.tiempo_entrega_max_dias,
            pp.es_principal
     FROM producto_proveedor pp
     JOIN proveedores pr ON pr.id = pp.proveedor_id
     WHERE pp.producto_id = $1 AND pp.activo = 1 AND pr.activo = 1
     ORDER BY pp.costo_unitario ASC`,
    [producto.id],
  );

  const HOLDING_PCT = 0.25; // costo anual de mantener = 25% del costo unitario
  const leadMedio = (p) => {
    if (p.lead_dias != null) return p.lead_dias;
    const { tiempo_entrega_min_dias: min, tiempo_entrega_max_dias: max } = p;
    if (min != null && max != null) return (min + max) / 2;
    return p.tiempo_entrega_dias ?? null;
  };

  const metricas = proveedores.map((p) => {
    const lead = leadMedio(p);
    const unidadesMin = p.pedido_minimo_monto > 0 && p.costo_unitario > 0
      ? Math.max(1, Math.ceil(p.pedido_minimo_monto / p.costo_unitario))
      : null;
    const demandaAnual = velocidad * 365;
    const eoq = demandaAnual > 0 && p.costo_envio > 0 && p.costo_unitario > 0
      ? Math.ceil(Math.sqrt((2 * demandaAnual * p.costo_envio) / (HOLDING_PCT * p.costo_unitario)))
      : null;
    // Amortize shipping over min-order units (or EOQ when no min order);
    // landed is never understated by shipping we can't place.
    const unidadesAmortizacion = unidadesMin ?? eoq;
    const landed = p.costo_unitario +
      (unidadesAmortizacion ? p.costo_envio / unidadesAmortizacion : 0);
    // confiabilidad desconocida -> sin SS computable, no "máximo"
    const ss = lead != null && p.confiabilidad_pct != null
      ? Math.ceil(velocidad * lead * (1 - p.confiabilidad_pct / 100))
      : null;
    const rop = lead != null ? Math.ceil(velocidad * lead) + (ss ?? 0) : null;
    const margenActual = producto.precio_venta > 0
      ? (producto.precio_venta - landed) / producto.precio_venta
      : null;
    return {
      proveedor: p.nombre, es_principal: !!p.es_principal,
      costo_unitario: p.costo_unitario, confiabilidad_pct: p.confiabilidad_pct,
      envio: p.costo_envio, pedido_minimo_monto: p.pedido_minimo_monto,
      lead_medio_dias: lead, unidades_min_pedido: unidadesMin,
      landed_unitario: +landed.toFixed(2), eoq,
      stock_seguridad: ss, punto_reposicion: rop,
      margen_actual_pct: margenActual != null ? +(margenActual * 100).toFixed(1) : null,
    };
  });

  // Deterministic verdict — the recommendation is data, not prose:
  // lowest landed cost wins (ties keep the first row, ordered by unit cost);
  // suggested qty covers max(EOQ, min-order units, ROP deficit).
  let veredicto = null;
  const enQuiebre = producto.stock_actual <= producto.stock_minimo;
  if (metricas.length) {
    const mejor = metricas.reduce((a, b) => (b.landed_unitario < a.landed_unitario ? b : a));
    const faltante = Math.max(0, (mejor.punto_reposicion ?? producto.stock_minimo) - producto.stock_actual);
    const sugerida = Math.max(mejor.eoq ?? 0, mejor.unidades_min_pedido ?? 0, faltante) || null;
    veredicto = { proveedor: mejor.proveedor, cantidad_sugerida: sugerida, faltante_para_rop: faltante };
  }

  return {
    producto,
    velocidad_diaria: +velocidad.toFixed(2),
    dias_cobertura: velocidad > 0 ? +(producto.stock_actual / velocidad).toFixed(1) : null,
    en_quiebre: enQuiebre,
    ventas_perdidas_diarias: enQuiebre && producto.stock_actual === 0
      ? +velocidad.toFixed(2)
      : null,
    ventas: v,
    proveedores: metricas,
    veredicto,
  };
}

async function preciosCompetencia({ sku }) {
  const producto = await productoPorSku(sku);
  if (!producto) return { error: `producto ${sku} no existe` };
  const { rows } = await poolProductos.query(
    `SELECT cadena, precio, precio_lista, fecha_snapshot
     FROM v_precios_competencia_actual
     WHERE producto_id = $1
     ORDER BY cadena`,
    [producto.id],
  );
  return { producto, competencia: rows };
}

// Catalog-wide pricing position vs competition — no SKU needed.
// price index = our price / market average (>1 = we are expensive).
// headroom = how far below the market average we are (raise-price room);
// pressure = how far above the market average we are (defend-or-lower).
async function comparativaCompetencia({ n }) {
  const limite = clamp(n, 8);
  const { rows } = await poolProductos.query(
    // DISTINCT ON guards against duplicate principal-supplier rows.
    `SELECT DISTINCT ON (p.id)
            p.sku, p.nombre, p.categoria, p.precio_venta,
            c.min_precio, c.avg_precio, c.cadenas,
            pp.costo_unitario,
            coalesce(v.unidades_total, 0)::int AS unidades
     FROM productos p
     JOIN (
       SELECT producto_id, min(precio) AS min_precio,
              avg(precio) AS avg_precio, count(*)::int AS cadenas
       FROM v_precios_competencia_actual
       WHERE precio IS NOT NULL
       GROUP BY producto_id
     ) c ON c.producto_id = p.id
     LEFT JOIN producto_proveedor pp
       ON pp.producto_id = p.id AND pp.es_principal = 1 AND pp.activo = 1
     LEFT JOIN v_ventas_producto v ON v.producto_id = p.id
     WHERE p.precio_venta > 0
     ORDER BY p.id, pp.costo_unitario ASC`,
  );
  if (!rows.length) return { error: 'sin datos de competencia' };

  const items = rows.map((r) => {
    const indice = r.avg_precio > 0 ? r.precio_venta / r.avg_precio : null;
    const headroomPct = r.avg_precio > 0
      ? ((r.avg_precio - r.precio_venta) / r.precio_venta) * 100
      : null;
    // Pressure vs the market average — the min is outlier-prone in
    // scraped data (a $49 "price" would claim +4000% pressure).
    const presionPct = r.avg_precio > 0
      ? ((r.precio_venta - r.avg_precio) / r.avg_precio) * 100
      : null;
    const margenPct = r.costo_unitario > 0
      ? +(((r.precio_venta - r.costo_unitario) / r.precio_venta) * 100).toFixed(1)
      : null;
    // Margin we would keep if we priced at the market average — the
    // real "is there profit to gain" datum: needs our supplier cost.
    const margenMercadoPct = r.costo_unitario > 0 && r.avg_precio > 0
      ? +(((r.avg_precio - r.costo_unitario) / r.avg_precio) * 100).toFixed(1)
      : null;
    // Extra profit captured by moving our price to the market average.
    const gananciaPotencial = r.avg_precio > r.precio_venta
      ? +((r.avg_precio - r.precio_venta) * r.unidades).toFixed(2)
      : 0;
    return {
      sku: r.sku, nombre: r.nombre, categoria: r.categoria,
      precio_venta: r.precio_venta, mercado_min: r.min_precio,
      mercado_avg: +Number(r.avg_precio).toFixed(2), cadenas: r.cadenas,
      unidades: r.unidades,
      margen_pct: margenPct,
      margen_mercado_pct: margenMercadoPct,
      ganancia_potencial: gananciaPotencial,
      indice: indice != null ? +indice.toFixed(3) : null,
      headroom_pct: headroomPct != null ? +headroomPct.toFixed(1) : null,
      presion_pct: presionPct != null ? +presionPct.toFixed(1) : null,
    };
  });

  const caros = items.filter((i) => i.indice > 1.05);
  const baratos = items.filter((i) => i.indice < 0.95);
  const indicePromedio = items.reduce((a, i) => a + (i.indice ?? 1), 0) / items.length;

  return {
    resumen: {
      productos: items.length,
      indice_promedio: +indicePromedio.toFixed(3),
      sobre_mercado: caros.length,
      bajo_mercado: baratos.length,
      alineados: items.length - caros.length - baratos.length,
    },
    // Raise-price candidates: below market AND margin improves if we
    // reach it — ranked by the actual profit the move would capture.
    oportunidades_subir: baratos
      .filter((i) => i.margen_mercado_pct != null && i.margen_mercado_pct > i.margen_pct)
      .sort((a, b) => b.ganancia_potencial - a.ganancia_potencial)
      .slice(0, limite),
    // defend-or-lower candidates: most above the market average
    // (same ±5% band as the aligned count, for coherence)
    presion_competitiva: items
      .filter((i) => i.presion_pct > 5)
      .sort((a, b) => b.presion_pct - a.presion_pct)
      .slice(0, limite),
  };
}

// Registry — the context planner (T26) introspects this.
export const TOOLS = {
  ventasPorProducto: {
    descripcion: 'Unidades vendidas de un producto (por canal y rango de fechas)',
    run: ventasPorProducto,
  },
  topProductos: {
    descripcion: 'Ranking de productos más vendidos (opcional por categoría)',
    run: topProductos,
  },
  compararProveedores: {
    descripcion: 'Costos, lead time y condiciones por proveedor para un SKU',
    run: compararProveedores,
  },
  performanceProveedor: {
    descripcion: 'Scorecard de un proveedor: confiabilidad, entregas, órdenes',
    run: performanceProveedor,
  },
  ordenesPendientes: {
    descripcion: 'Órdenes de compra esperando aprobación',
    run: ordenesPendientes,
  },
  stockBajo: {
    descripcion: 'Productos en o por debajo del stock mínimo',
    run: stockBajo,
  },
  preciosCompetencia: {
    descripcion: 'Último precio por cadena competidora para un SKU',
    run: preciosCompetencia,
  },
  metricasRecompra: {
    descripcion: 'Métricas determinísticas de recompra: velocidad, EOQ, SS, ROP, landed cost, margen',
    run: metricasRecompra,
  },
  comparativaCompetencia: {
    descripcion: 'Posición de precios del catálogo vs competencia: índice, oportunidades y presión',
    run: comparativaCompetencia,
  },
};

// Runs a tool by name; unknown names and bad params fail soft.
// tool.run is also fail-soft (wrapped below) so direct callers of
// the registry can't throw into the pipeline either.
export async function runTool(nombre, params = {}) {
  const tool = TOOLS[nombre];
  if (!tool) return { error: `tool desconocida: ${nombre}` };
  return tool.run(params);
}

for (const [nombre, tool] of Object.entries(TOOLS)) {
  const inner = tool.run;
  tool.run = async (params) => {
    try {
      return await inner(params);
    } catch (err) {
      return { error: `${nombre} falló: ${err.message}` };
    }
  };
}
