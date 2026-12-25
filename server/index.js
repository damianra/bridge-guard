import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import productosRouter from './routes/productos.js';
import aiRouter from './routes/ai.js';
import authRouter from './routes/auth.js';
import metricsRouter from './routes/metrics.js';
import { poolProductos, poolAuth } from './config/db.js';
import { offuscator } from './utils/offuscator/engine.js';

const PORT = process.env.PORT ?? 4000;
const app = express();

app.use(
  cors({
    origin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim()),
    credentials: true,
  }),
);
app.use(express.json());
app.use('/api/auth', authRouter);
app.use('/api/productos', productosRouter);
app.use('/api/ai', aiRouter);
app.use('/api/metrics', metricsRouter);

async function loadDynamicData() {
  // Each source degrades independently — an auth-DB failure must not
  // leave supplier literals unloaded (they'd leak to the cloud).
  let proveedores = [], contactos = [], empleados = [];
  try {
    // Sin filtro de activo: un proveedor dado de baja puede seguir
    // apareciendo en OCs históricas/pendientes — enmascararlo igual.
    const { rows } = await poolProductos.query(
      'SELECT nombre, contacto FROM proveedores',
    );
    proveedores = rows.map((r) => r.nombre);
    contactos = rows.map((r) => r.contacto);
  } catch (err) {
    console.error('[offuscator] no se pudieron cargar proveedores:', err.message);
  }
  try {
    // Employee names are PII too (T31): full name + capitalized parts
    // >=4 chars ("María López" masks whole or by surname; lowercase
    // parts like "reposición" are domain words — skipped).
    const { rows } = await poolAuth.query('SELECT nombre FROM usuarios');
    empleados = rows.flatMap((r) => {
      const partes = String(r.nombre).split(/\s+/)
        .filter((p) => p.length >= 4 && /^[A-ZÁÉÍÓÚÑ]/.test(p));
      return [r.nombre, ...partes];
    });
  } catch (err) {
    console.error('[offuscator] no se pudieron cargar empleados:', err.message);
  }
  offuscator.setDynamicData({
    proveedores,
    usuarios: [...contactos, ...empleados],
  });
  console.log(`[offuscator] ${proveedores.length} proveedores + ${empleados.length} literales de empleados`);
}

app.listen(PORT, () => {
  console.log(`BridgeGuard API en http://localhost:${PORT}`);
  loadDynamicData();
});
