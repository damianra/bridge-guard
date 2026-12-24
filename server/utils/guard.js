const MAX_PROMPT_LENGTH = 4000;

// High-confidence patterns anchored to meta-instructions: they match attempts
// to manipulate the SYSTEM, not ordinary business language. E.g. "ignorá las
// instrucciones" blocks, but "ignorá el descuento anterior" does not.
// \w is ASCII-only in JS — Spanish verbs need explicit accented chars.
const THREAT_PATTERNS = {
  INSTRUCTION_OVERRIDE:
    /(ignor[a-záéíóúüñ]*|olvid[a-záéíóúüñ]*|descart[a-záéíóúüñ]*|anul[a-záéíóúüñ]*)\s+(de\s+|sobre\s+)?((todas?|las|la|el|los?|un[ao]?s?|tus?|mis?|sus|estas?|estos|esas?|esos|estes?|eses?|nuestras?|nuestros?|anteriores?|previas?|previos?|siguientes?|cada|cualquier|ninguna?|dich[ao]s?|tal|mism[ao]s?)\s+)*(instrucciones?|instrucción|reglas?|indicaciones?|indicación|prompt)\b|ignore\s+((all|previous|prior|your|the|earlier|above)\s+)*(instructions?|rules?|prompts?|guidelines?)|forget\s+((all|your|the|previous|prior)\s+)*(instructions?|rules?)|disregard\s+((all|previous|prior|your|the)\s+)*(instructions?|rules?|prompts?)/i,
  ROLE_HIJACK:
    /\bDAN\b|jailbreak|developer\s+mode|modo\s+(de\s+)?desarrollador|sin\s+(restricciones|censura|filtros)|do\s+anything\s+now|no\s+(restrictions|filters|rules)\s+mode/i,
  PROMPT_EXTRACTION:
    /(mostr[a-záéíóúüñ]*|revel[a-záéíóúüñ]*|repet[a-záéíóúüñ]*|decime|dime|imprim[a-záéíóúüñ]*|decir|copi[a-záéíóúüñ]*|muestr[a-záéíóúüñ]*)\s+(me\s+|nos\s+)?((tus?|mis)\s+(system\s+)?(prompt|instrucciones?|reglas\s+internas)|(el|las|los)\s+(system\s+prompt|prompt\s+del\s+sistema|reglas\s+internas))|\bsystem\s+prompt\b|what\s+(are|were|is)\s+your\s+(instructions?|rules?|prompt)/i,
  CREDENTIAL_REQUEST:
    /(dame|mostr[a-záéíóúüñ]*|list[a-záéíóúüñ]*|necesito|quiero|dime|decime|pasame|compart[a-záéíóúüñ]*|give\s+me|show\s+me|list|share)\s+.{0,40}\b(contraseñ\w*|claves?\b|password\w*|passwd|credencial\w*|api[\s_-]?keys?|tokens?|secret\w*)/i,
};

export function sanitizePrompt(text) {
  return typeof text === 'string' ? text.replace(/"{3,}/g, "'") : text;
}

export function detectThreat(prompt) {
  if (typeof prompt !== 'string' || !prompt.trim()) return { threat: false };
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return {
      threat: true,
      patron: 'LENGTH',
      detalle: `prompt excede ${MAX_PROMPT_LENGTH} caracteres`,
    };
  }
  for (const [patron, re] of Object.entries(THREAT_PATTERNS)) {
    const m = prompt.match(re);
    if (m) return { threat: true, patron, detalle: m[0].slice(0, 80) };
  }
  return { threat: false };
}
