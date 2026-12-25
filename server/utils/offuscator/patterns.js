export const PATTERNS = {
  EMAIL: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  TELEFONO: /\+\d{1,3}[\d\s().-]{7,}\d/g,
  COD_PROV: /\bPROV-\d{4,}\b/g,
  ORDEN_COMPRA: /\bOC-\d{3,}\b/g,
  SKU_MR: /\bMR\d{5}\b/g,
  MONTO: /\$\s?\d(?:[\d.,]*\d)?|\bUSD\s?\d(?:[\d.,]*\d)?/g,
  MARGEN: /\b\d{1,3}(?:[.,]\d{1,2})?\s?%/g,
  // Argentine PII (T31): dashed CUIT 20-12345678-9, prefixed CUIT/CUIL
  // (dash optional), and bare 11-digit — over-masking a code is safe.
  CUIT: /\b(?:CUIT|CUIL|C\.U\.I\.T\.?|C\.U\.I\.L\.?)\s*:?\s*\d{2}-?\d{8}-?\d\b|\b\d{2}-\d{8}-\d\b|\b\d{11}\b/gi,
  // DNI: explicit prefix, or dotted 30.123.456 — bare 7-8 digits are
  // too FP-prone vs quantities/amounts, intentionally not covered.
  DNI: /\b(?:DNI|D\.N\.I\.?|documento)\s*:?\s*\d{1,2}(?:\.?\d{3}){2}\b|\b\d{2}\.\d{3}\.\d{3}\b/gi,
  // Street addresses: "Calle San Martín 1234", "Av. Corrientes 1500".
  DOMICILIO: /\b(?:calle|av\.?|avenida|pasaje|bulevar|boulevard|camino|ruta)\s+[A-ZÁÉÍÓÚÑ][\p{L}'.]*(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}'.]*)*\s+\d{1,5}\b/giu,
  // CBU/IBAN-length account numbers (22 digits).
  CBU: /\b\d{22}\b/g,
};

// Fallback name list, merged at runtime with proveedores.contacto from the DB.
export const USUARIOS_COMUNES = [
  'Damian', 'Damián', 'Carlos', 'María', 'Juan', 'Ana', 'Pedro',
  'Lucía', 'Roberto', 'Martín', 'Sofía', 'Diego',
];
