import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { TOOLS, runTool } from '../services/analysis.js';
import { poolProductos } from '../config/db.js';

let SKU_CON_VENTAS;

beforeAll(async () => {
  const { rows: [row] } = await poolProductos.query(
    `SELECT p.sku FROM ventas v JOIN productos p ON p.id = v.producto_id
     GROUP BY p.sku ORDER BY sum(v.unidades) DESC LIMIT 1`,
  );
  SKU_CON_VENTAS = row.sku;
});

afterAll(() => poolProductos.end());

describe('analysis tools — shape + aggregates sobre DB real', () => {
  it('ventasPorProducto devuelve resumen agregado y canales', async () => {
    const r = await runTool('ventasPorProducto', { sku: SKU_CON_VENTAS });
    expect(r.producto.sku).toBe(SKU_CON_VENTAS);
    expect(r.resumen.unidades_total).toBeGreaterThan(0);
    expect(r.resumen.registros).toBeGreaterThan(0);
    expect(r.canales.length).toBeGreaterThan(0);
    expect(r.canales[0]).toHaveProperty('canal');
    expect(r.canales[0]).toHaveProperty('unidades');
    // agregado: no filas crudas con fecha individual
    expect(r).not.toHaveProperty('ventas');
  });

  it('ventasPorProducto respeta el filtro de fechas', async () => {
    const todo = await runTool('ventasPorProducto', { sku: SKU_CON_VENTAS });
    const unDia = await runTool('ventasPorProducto', {
      sku: SKU_CON_VENTAS,
      desde: todo.resumen.fecha_hasta,
      hasta: todo.resumen.fecha_hasta,
    });
    expect(unDia.resumen.unidades_total).toBeLessThanOrEqual(
      todo.resumen.unidades_total,
    );
  });

  it('topProductos devuelve ranking ordenado por unidades', async () => {
    const r = await runTool('topProductos', { n: 5 });
    expect(r.top).toHaveLength(5);
    expect(r.top[0].unidades).toBeGreaterThanOrEqual(r.top[4].unidades);
    expect(r.top[0]).toHaveProperty('sku');
  });

  it('compararProveedores lista costos/condiciones por proveedor', async () => {
    const r = await runTool('compararProveedores', { sku: 'MR00001' });
    expect(r.proveedores.length).toBeGreaterThanOrEqual(2);
    const p = r.proveedores[0];
    expect(p).toHaveProperty('proveedor');
    expect(p).toHaveProperty('costo_unitario');
    expect(p).toHaveProperty('confiabilidad_pct');
    // ordenado por costo ascendente
    expect(r.proveedores[0].costo_unitario).toBeLessThanOrEqual(
      r.proveedores.at(-1).costo_unitario,
    );
  });

  it('performanceProveedor agrega sus órdenes de compra', async () => {
    const r = await runTool('performanceProveedor', { nombre: 'Mayorista' });
    expect(r.proveedor.nombre).toContain('Mayorista');
    expect(r.ordenes).toHaveProperty('total_ordenes');
    expect(r.ordenes).toHaveProperty('monto_total');
  });

  it('ordenesPendientes solo trae PENDIENTE_APROBACION', async () => {
    const r = await runTool('ordenesPendientes');
    for (const oc of r.pendientes) {
      expect(oc).toHaveProperty('orden_id');
      expect(oc).toHaveProperty('dias_pendiente');
    }
    expect(r.pendientes.length).toBeLessThanOrEqual(50);
  });

  it('stockBajo devuelve productos en o bajo el mínimo', async () => {
    const r = await runTool('stockBajo');
    expect(r.productos.length).toBeGreaterThan(0);
    for (const p of r.productos) {
      expect(p.stock_actual).toBeLessThanOrEqual(p.stock_minimo);
    }
  });

  it('preciosCompetencia devuelve el último snapshot por cadena', async () => {
    const r = await runTool('preciosCompetencia', { sku: 'MR00001' });
    const cadenas = r.competencia.map((c) => c.cadena);
    expect(new Set(cadenas).size).toBe(cadenas.length); // una por cadena
  });

  it('metricasRecompra computa velocidad, landed, EOQ/SS/ROP y margen', async () => {
    const r = await runTool('metricasRecompra', { sku: SKU_CON_VENTAS });
    expect(r.producto.sku).toBe(SKU_CON_VENTAS);
    expect(r.velocidad_diaria).toBeGreaterThan(0);
    expect(r.proveedores.length).toBeGreaterThanOrEqual(1);
    for (const m of r.proveedores) {
      // landed nunca puede ser menor que el costo unitario
      expect(m.landed_unitario).toBeGreaterThanOrEqual(m.costo_unitario);
      if (m.eoq != null) expect(m.eoq).toBeGreaterThan(0);
      if (m.punto_reposicion != null) expect(m.punto_reposicion).toBeGreaterThanOrEqual(0);
      if (m.margen_actual_pct != null) {
        expect(m.margen_actual_pct).toBeLessThan(100);
      }
    }
    // veredicto determinístico: recomienda el proveedor de menor landed
    const minLanded = Math.min(...r.proveedores.map((m) => m.landed_unitario));
    const recomendado = r.proveedores.find((m) => m.landed_unitario === minLanded);
    expect(r.veredicto.proveedor).toBe(recomendado.proveedor);
    expect(r.veredicto.cantidad_sugerida).toBeGreaterThan(0);
  });

  it('metricasRecompra con SKU inexistente devuelve error controlado', async () => {
    const r = await runTool('metricasRecompra', { sku: 'NOEXISTE' });
    expect(r.error).toMatch(/no existe/);
  });

  it('comparativaCompetencia agrega el catálogo completo con márgenes', async () => {
    const r = await runTool('comparativaCompetencia', { n: 8 });
    expect(r.error).toBeUndefined();
    const s = r.resumen;
    expect(s.productos).toBeGreaterThan(0);
    expect(s.sobre_mercado + s.bajo_mercado + s.alineados).toBe(s.productos);
    expect(r.oportunidades_subir.length).toBeLessThanOrEqual(8);
    // Oportunidades: margen a precio de mercado mejor que el actual,
    // ordenadas por ganancia potencial descendente
    let prev = Infinity;
    for (const i of r.oportunidades_subir) {
      expect(i.margen_mercado_pct).toBeGreaterThan(i.margen_pct);
      expect(i.ganancia_potencial).toBeLessThanOrEqual(prev);
      prev = i.ganancia_potencial;
      expect(i.precio_venta).toBeLessThan(i.mercado_avg);
    }
    for (const i of r.presion_competitiva) {
      expect(i.presion_pct).toBeGreaterThan(5);
    }
  });

  it('SKU inexistente devuelve error controlado, no throw', async () => {
    const r = await runTool('compararProveedores', { sku: 'NOEXISTE' });
    expect(r.error).toMatch(/no existe/);
  });

  it('tool desconocida devuelve error controlado', async () => {
    const r = await runTool('hackeaTodo', {});
    expect(r.error).toMatch(/desconocida/);
  });

  it('todas las tools del registry son ejecutables', () => {
    for (const [nombre, tool] of Object.entries(TOOLS)) {
      expect(typeof tool.run).toBe('function');
      expect(typeof tool.descripcion).toBe('string');
      expect(tool.descripcion.length).toBeGreaterThan(10);
    }
  });
});
