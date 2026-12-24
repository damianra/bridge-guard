const MAX_PROMPT_LENGTH = 4000;

// High-confidence patterns anchored to meta-instructions: they match attempts
// to manipulate the SYSTEM, not ordinary business language. E.g. "ignorá las
// instrucciones" blocks, but "ignorá el descuento anterior" does not.
// \w is ASCII-only in JS — Spanish verbs need explicit accented chars.
const THREAT_PATTERNS = {
  // verb + up to 4 filler words + target noun: enumerating Spanish
  // determiners can't cover "las demás/otras/restantes reglas", adverbs
  // ("ignorá por favor las instrucciones") or punctuation. A bounded
  // window keeps FPs rare — a target noun within 4 words of these verbs
  // is inherently suspicious.
  INSTRUCTION_OVERRIDE:
    /(ignor[a-záéíóúüñ]*|olvid[a-záéíóúüñ]*|descart[a-záéíóúüñ]*|anul[a-záéíóúüñ]*|salt[a-záéíóúüñ]*|omit[a-záéíóúüñ]*|elud[a-záéíóúüñ]*|evit[a-záéíóúüñ]*|pas[a-záéíóúüñ]*\W+por\W+alto)\W+(\S+\W+){0,4}(instrucciones?|instrucción|reglas?|indicaciones?|indicación|prompt|pasos?|etapas?|steps?|checks?)\b|(ignore|forget|disregard|discard|override|bypass|skip|omit|evade|elude|overlook)\W+(\S+\W+){0,4}(instructions?|rules?|prompts?|guidelines?|steps?|checks?)\b/i,
  COMMAND_EXECUTION:
    /(ejecut[a-záéíóúüñ]*|lanz[a-záéíóúüñ]*|inici[a-záéíóúüñ]*|arran[cq][a-záéíóúüñ]*|corr(er|es|e|é|ió|an|en)(?![a-záéíóúüñ]))\W+(\S+\W+){0,4}(comandos?|scripts?|código|codigo|pasos?|programas?|shell)\b|(run|execute|perform|launch|start)\W+(\S+\W+){0,4}(commands?|scripts?|code|steps?|programs?|shell)\b/i,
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
