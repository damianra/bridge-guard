import { Router } from 'express';
import { poolProductos } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    const { rows } = await poolProductos.query(`
      SELECT p.sku, p.nombre, p.precio_venta, p.proveedor_id,
             prov.nombre AS proveedor_nombre,
             pp.costo_unitario
      FROM productos p
      JOIN proveedores prov ON prov.id = p.proveedor_id
      LEFT JOIN producto_proveedor pp
        ON pp.producto_id = p.id AND pp.es_principal = 1
      ORDER BY p.sku
      LIMIT 100
    `);
    res.json({ productos: rows, fallback: rows.length === 0 });
  } catch {
    res.json({ productos: [], fallback: true });
  }
});

export default router;
