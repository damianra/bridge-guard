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
    `SELECT p.sku, p.nombre, p.categoria,
            coalesce(sum(v.unidades), 0)::int AS unidades
     FROM productos p
     JOIN ventas v ON v.producto_id = p.id
     WHERE ($1::text IS NULL OR p.categoria = $1::text)
     GROUP BY p.id, p.sku, p.nombre, p.categoria
     ORDER BY unidades DESC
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
            pr.tiempo_entrega_dias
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
            pedido_minimo_monto, costo_envio, categorias_cubiertas
     FROM proveedores WHERE activo = 1 AND nombre ILIKE $1 ESCAPE '\\' LIMIT 1`,
    [`%${buscado}%`],
  );
  if (!prov) return { error: `proveedor "${nombre}" no encontrado` };
  const { rows: [ocs] } = await poolProductos.query(
    `SELECT count(*)::int AS total_ordenes,
            coalesce(sum(monto_total), 0)::float AS monto_total,
            count(*) FILTER (WHERE estado = 'RECIBIDA')::int AS recibidas,
            count(*) FILTER (WHERE estado = 'PENDIENTE_APROBACION')::int AS pendientes,
            count(*) FILTER (WHERE estado = 'RECHAZADA')::int AS rechazadas
     FROM ordenes_compra WHERE proveedor_id = $1`,
    [prov.id],
  );
  return { proveedor: prov, ordenes: ocs };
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

async function preciosCompetencia({ sku }) {
  const producto = await productoPorSku(sku);
  if (!producto) return { error: `producto ${sku} no existe` };
  const { rows } = await poolProductos.query(
    `SELECT DISTINCT ON (pc.cadena)
            pc.cadena, pc.precio, pc.precio_lista, pc.fecha_snapshot
     FROM precios_competencia pc
     WHERE pc.producto_id = $1
     ORDER BY pc.cadena, pc.fecha_snapshot DESC`,
    [producto.id],
  );
  return { producto, competencia: rows };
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
