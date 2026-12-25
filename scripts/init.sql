CREATE TABLE IF NOT EXISTS consultas_log (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMP DEFAULT NOW(),
  prompt_original TEXT NOT NULL,
  prompt_ofuscado TEXT,
  producto_sku VARCHAR(20),
  classification VARCHAR(10) NOT NULL,
  motivo_clasificacion TEXT,
  total_protected INTEGER DEFAULT 0,
  detalles_proteccion JSONB,
  modo_offline BOOLEAN DEFAULT FALSE,
  ruta VARCHAR(10),
  respuesta_final TEXT,
  tiempo_total_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_consultas_log_fecha ON consultas_log (created_at DESC);

ALTER TABLE consultas_log ADD COLUMN IF NOT EXISTS user_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_consultas_log_user ON consultas_log (user_id);
