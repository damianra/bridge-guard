import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import productosRouter from './routes/productos.js';
import aiRouter from './routes/ai.js';
import { poolProductos } from './config/db.js';
import { offuscator } from './utils/offuscator/engine.js';

const PORT = process.env.PORT ?? 4000;
const app = express();

app.use(cors());
app.use(express.json());
app.use('/api/productos', productosRouter);
app.use('/api/ai', aiRouter);

async function loadDynamicData() {
  try {
    const { rows } = await poolProductos.query(
      'SELECT nombre, contacto FROM proveedores WHERE activo = 1',
    );
    offuscator.setDynamicData({
      proveedores: rows.map((r) => r.nombre),
      usuarios: rows.map((r) => r.contacto),
    });
    console.log(`[offuscator] ${rows.length} proveedores cargados como literales`);
  } catch (err) {
    console.error('[offuscator] no se pudieron cargar datos dinámicos:', err.message);
  }
}

app.listen(PORT, () => {
  console.log(`BridgeGuard API en http://localhost:${PORT}`);
  loadDynamicData();
});
