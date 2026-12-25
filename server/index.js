import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import productosRouter from './routes/productos.js';
import aiRouter from './routes/ai.js';
import authRouter from './routes/auth.js';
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

async function loadDynamicData() {
  try {
    // Sin filtro de activo: un proveedor dado de baja puede seguir
    // apareciendo en OCs históricas/pendientes — enmascararlo igual.
    const { rows } = await poolProductos.query(
      'SELECT nombre, contacto FROM proveedores',
    );
    // Employee names are PII too (T31): full name + parts >=4 chars so
    // "María López" masks whole or by surname.
    const { rows: empleados } = await poolAuth.query(
      'SELECT nombre FROM usuarios',
    );
    const nombresEmpleados = empleados.flatMap((r) => {
      const partes = String(r.nombre).split(/\s+/).filter((p) => p.length >= 4);
      return [r.nombre, ...partes];
    });
    offuscator.setDynamicData({
      proveedores: rows.map((r) => r.nombre),
      usuarios: [...rows.map((r) => r.contacto), ...nombresEmpleados],
    });
    console.log(`[offuscator] ${rows.length} proveedores + ${empleados.length} empleados como literales`);
  } catch (err) {
    console.error('[offuscator] no se pudieron cargar datos dinámicos:', err.message);
  }
}

app.listen(PORT, () => {
  console.log(`BridgeGuard API en http://localhost:${PORT}`);
  loadDynamicData();
});
