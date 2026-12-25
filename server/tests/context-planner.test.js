import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { planContext } from '../services/context-planner.js';
import { offuscator } from '../utils/offuscator/engine.js';
import { poolProductos } from '../config/db.js';

let SKU_CON_VENTAS;

beforeAll(async () => {
  const { rows: [row] } = await poolProductos.query(
    `SELECT p.sku FROM ventas v JOIN productos p ON p.id = v.producto_id
     GROUP BY p.sku ORDER BY sum(v.unidades) DESC LIMIT 1`,
  );
  SKU_CON_VENTAS = row.sku;
  offuscator.setDynamicData({
    proveedores: ['Distribuidora Nacional SA', 'Mayorista Central SA'],
    usuarios: [],
  });
});

afterAll(() => poolProductos.end());

describe('context planner', () => {
  it('pregunta de ventas + SKU → planea ventasPorProducto', async () => {
    const r = await planContext(`¿cómo vienen las ventas de ${SKU_CON_VENTAS}?`);
    expect(r.tools).toContain('ventasPorProducto');
    expect(r.texto).toContain(SKU_CON_VENTAS);
    expect(r.texto).toMatch(/unidades/);
  });

  it('mención de proveedor real → planea performanceProveedor', async () => {
    const r = await planContext('¿cómo viene Distribuidora Nacional SA con las entregas?');
    expect(r.tools[0]).toBe('performanceProveedor');
    expect(r.texto).toContain('Distribuidora Nacional SA');
    expect(r.texto).toMatch(/confiabilidad \d+%/);
  });

  it('pregunta de stock → planea stockBajo', async () => {
    const r = await planContext('¿qué productos están con stock bajo o faltantes?');
    expect(r.tools).toContain('stockBajo');
  });

  it('pregunta genérica sin señales → sin tools, texto vacío', async () => {
    const r = await planContext('¿cómo está el clima hoy?');
    expect(r.tools).toEqual([]);
    expect(r.texto).toBe('');
  });

  it('cap de 2 tools aunque varias keywords matcheen', async () => {
    const r = await planContext(
      `¿ventas y proveedores de ${SKU_CON_VENTAS}? también quiero stock y órdenes pendientes`,
    );
    expect(r.tools.length).toBeLessThanOrEqual(2);
  });

  it('los agregados quedan enmascarados: montos, %, SKU y proveedores', async () => {
    const r = await planContext(`compará proveedores para MR00001, ¿hay alternativa de costo?`);
    expect(r.tools).toContain('compararProveedores');
    expect(r.texto).toMatch(/\$\d/);
    const { offuscatedText } = offuscator.offuscate(r.texto);
    expect(offuscatedText).toMatch(/\[MONTO_[0-9A-F]{6}\]/);
    expect(offuscatedText).toMatch(/\[MARGEN_[0-9A-F]{6}\]/);
    expect(offuscatedText).toMatch(/\[SKU_MR_[0-9A-F]{6}\]/);
    expect(offuscatedText).not.toContain('Distribuidora Nacional SA');
    expect(offuscatedText).not.toContain('Mayorista Central SA');
  });

  it('SKU en el prompt gana sobre el producto seleccionado', async () => {
    const r = await planContext('ventas del MR00001', { sku: SKU_CON_VENTAS });
    expect(r.tools).toContain('ventasPorProducto');
    expect(r.texto).toContain('MR00001');
  });

  it('"coordenar" no dispara ordenesPendientes (word boundary)', async () => {
    const r = await planContext('¿cómo coordino las compras del trimestre?');
    expect(r.tools).not.toContain('ordenesPendientes');
  });

  it('recompra + SKU → planea metricasRecompra con valores computados', async () => {
    const r = await planContext(`informe de recompra de ${SKU_CON_VENTAS}`);
    expect(r.tools).toContain('metricasRecompra');
    expect(r.texto).toMatch(/velocidad [\d.]+ u\/día/);
    expect(r.texto).toMatch(/EOQ \d+u/);
  });

  it('keywords en inglés también disparan tools (post-i18n)', async () => {
    const r = await planContext(`restock report for ${SKU_CON_VENTAS}, compare supplier costs`);
    expect(r.tools.length).toBeGreaterThan(0);
    expect(r.tools).toContain('metricasRecompra');
  });
});
