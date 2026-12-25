export const PATTERNS = {
  EMAIL: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  // Phones: "+54 9 11 5555-1234" or bare 12-13 digit runs (5491155551234).
  TELEFONO: /\+\d{1,3}[\d\s().-]{7,}\d|\b\d{12,13}\b/g,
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
  // Lookarounds keep it out of scaled amounts (T58: "$14.567.890" and
  // "USD 14.567.890" would otherwise match the dotted group).
  DNI: /\b(?:DNI|D\.N\.I\.?|documento)\s*:?\s*\d{1,2}(?:\.?\d{3}){2}\b|(?<!USD\s?)(?<![\d$.,])\d{2}\.\d{3}\.\d{3}(?![\d.,])/gi,
  // Street addresses: "Calle San Martín 1234", "av corrientes 1500",
  // "Avenida 9 de Julio 123". Name part allows lowercase and digits —
  // the trailing street number is the real anchor; over-mask is safe.
  DOMICILIO: /\b(?:calle|av\.?|avenida|pasaje|bulevar|boulevard|camino|ruta)\s+[\p{L}\d][\p{L}\d'.]*(?:\s+[\p{L}\d][\p{L}\d'.]*)*\s+\d{1,5}\b/giu,
  // CBU/IBAN-length account numbers (22 digits).
  CBU: /\b\d{22}\b/g,
};

// Fallback name list, merged at runtime with proveedores.contacto from the DB.
export const USUARIOS_COMUNES = [
  'Damian', 'Damián', 'Carlos', 'María', 'Juan', 'Ana', 'Pedro',
  'Lucía', 'Roberto', 'Martín', 'Sofía', 'Diego',
];
