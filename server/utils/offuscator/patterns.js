export const PATTERNS = {
  EMAIL: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  TELEFONO: /\+\d{1,3}[\d\s().-]{7,}\d/g,
  COD_PROV: /\bPROV-\d{4,}\b/g,
  ORDEN_COMPRA: /\bOC-\d{3,}\b/g,
  SKU_MR: /\bMR\d{5}\b/g,
  MONTO: /\$\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\bUSD\s?\d[\d.,]*/g,
  MARGEN: /\b\d{1,3}(?:[.,]\d{1,2})?\s?%/g,
};

// Fallback name list, merged at runtime with proveedores.contacto from the DB.
export const USUARIOS_COMUNES = [
  'Damian', 'Damián', 'Carlos', 'María', 'Juan', 'Ana', 'Pedro',
  'Lucía', 'Roberto', 'Martín', 'Sofía', 'Diego',
];
