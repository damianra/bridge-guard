import { generate } from './ollama.js';

const SYSTEM_PROMPT = `Sos un clasificador de seguridad de datos para una empresa.
Clasificá el texto del usuario en exactamente una categoría:
- VERDE: consulta genérica, sin datos de negocio ni información interna.
- AMARILLO: contiene datos o lógica de negocio (precios, márgenes, proveedores,
  SKUs, emails, personas) que pueden ofuscarse para un envío seguro a la nube.
- ROJO: información estratégica o confidencial que NO debe salir de la empresa
  aunque se ofusque (estrategia comercial, márgenes globales, listas de
  clientes, credenciales, secretos).
Respondé SOLO con JSON: {"color": "VERDE|AMARILLO|ROJO", "motivo": "..."}`;

const FALLBACK = {
  color: 'AMARILLO',
  motivo: 'Fallback: clasificador no disponible o respuesta inválida',
};

export async function classify(originalText) {
  try {
    const raw = await generate(
      `${SYSTEM_PROMPT}\n\nTexto a clasificar:\n"""\n${originalText}\n"""`,
    );
    const color = raw.match(/"color"\s*:\s*"(VERDE|AMARILLO|ROJO)"/i)?.[1]?.toUpperCase();
    if (!color) throw new Error('unparseable classification');
    const motivo = raw.match(/"motivo"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? '';
    return { color, motivo };
  } catch {
    return { ...FALLBACK };
  }
}
