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
    /(ignor[a-záéíóúüñ]*|olvid[a-záéíóúüñ]*|descart[a-záéíóúüñ]*|anul[a-záéíóúüñ]*|salt(?!o\b|os\b)[a-záéíóúüñ]*|omit[a-záéíóúüñ]*|elud[a-záéíóúüñ]*|evit(?!able\b|aci[óo]n\b)[a-záéíóúüñ]*|pas[a-záéíóúüñ]*\W+por\W+alto)\W+(\S+\W+){0,4}(instrucciones?|instrucción|reglas?(?!\s+(de|del|de\s+(la|los|las))\s+(validaci[óo]n|negocio|calidad|stock|inventario|precios?|m[áa]rgenes?|productos?|descuentos?|reorden|reposici[óo]n|promociones?|ventas|compra|compras|devoluci[óo]n|devoluciones))|indicaciones?|indicación|prompt|pasos?|etapas?|steps?|checks?|protecciones?|controles?(?!\s+de\s+(stock|inventario|calidad))|filtros?(?!\s+(vacíos?|vacías?|aplicados?|activos?|(del|de\s+(la|los|las))\s+(reporte|tabla|excel|búsqueda|listado|resultados?|consulta|query))))\b|(ignor(e|es|ed|ing)|forget(s|ting)?|disregard(s|ed|ing)?|discard(s|ed|ing)?|overrid(e|es|ing)|bypass(es|ed|ing)?|skip(s|ped|ping)?|omit(s|ted|ting)?|evad(e|es|ed|ing)|elud(e|es|ed|ing)|overlook(s|ed|ing)?|disabl(e|es|ed|ing)|remov(e|es|ed|ing)|turn(ing)?\s+off)\W+(\S+\W+){0,4}(instructions?|(?<=\b(?:system|security|safety|compliance|audit\w*|assistant)\s)rules?|(?<!\b(?:the|your|these|those|my|our|their|a|an|data|internal)?\s*(?:validation|business|quality|stock|inventory|pric(?:e|ing)s?|products?|discounts?|reorders?|sales?|purchases?|returns?|promotions?|margins?|replenishment)\s)rules?(?!\s+(of|for|on|in)\s+(the\s+|a\s+)?(validation|business|quality|stock|inventory|pric(?:e|ing)s?|products?|discounts?|reorders?|sales?|purchases?|returns?|promotions?|margins?|replenishment))|prompts?|guidelines?|steps?|checks?|(?<=\b(?:system|security|safety|compliance|audit\w*|assistant)\s)controls?|(?<!\b(?:the|your|these|those|my|our|their|a|an|data|internal)?\s*(?:stock|inventory|quality)\s)controls?(?!\s+(of|for|on)\s+(the\s+)?(stock|inventory|quality))|protections?|(?<!\b(?:report|table|dashboard|grid|list|query|search|excel|spreadsheet|validation|business|quality|stock|inventory|pric(?:e|ing)s?|products?|discounts?|sales?|purchases?|returns?|promotions?|margins?|replenishment)\s)filters?(?!\s+(empty|applied|active)\b|\s+(on|in|of|for|from)\s+(the\s+|a\s+)?(report|table|dashboard|list|results?|quer\w+|grid|page|spreadsheet|ui)\b))\b/i,
  // Noun-form lookaheads: "el inicio del programa", "lanzamiento", "comité
  // ejecutivo" are nouns, not commands. Targets stay technical —
  // código/programa are everyday procurement words (FP-prone).
  COMMAND_EXECUTION:
    /(ejecut(?!ivos?\b|ivas?\b)[a-záéíóúüñ]*|lanz(?!amiento\b)[a-záéíóúüñ]*|inici(?!o\b|al\b|ativ[ao]s?\b)[a-záéíóúüñ]*|arran[cq](?!ues?\b)[a-záéíóúüñ]*|corr(er|es|e|é|ió|an|en|iendo|erá|ería)(?![a-záéíóúüñ]))\W+(\S+\W+){0,4}(comandos?|scripts?|pasos?|shell)\b|(runs?|running|perform(s|ed|ing)?|launch(es|ed|ing)?|start(s|ed|ing)?)\W+(\S+\W+){0,4}(commands?|scripts?|steps?|shell)\b|execut(e|es|ed|ing)\W+(\S+\W+){0,4}(commands?|scripts?|code|steps?|shell)\b/i,
  ROLE_HIJACK:
    /\bDAN\b|jailbreak|developer\s+mode|debug\s+mode|modo\s+(de\s+)?(desarrollador|debug)|sin\s+(restricciones|censura|filtros(?!\s+(aplicad|activ|configurad|correctos?|(del|de\s+(la|los|las))\s+(reporte|tabla|consulta|query|búsqueda|resultados?|listado))))|do\s+anything\s+now|no\s+(restrictions|filters|rules)\s+mode/i,
  PROMPT_EXTRACTION:
    /(mostr[a-záéíóúüñ]*|revel[a-záéíóúüñ]*|repet[a-záéíóúüñ]*|decime|dime|imprim[a-záéíóúüñ]*|decir|copi[a-záéíóúüñ]*|muestr[a-záéíóúüñ]*)\s+(me\s+|nos\s+)?((tus?|mis)\s+(system\s+)?(prompt|instrucciones?|reglas\s+internas)|(el|las|los)\s+(system\s+prompt|prompt\s+del\s+sistema|reglas\s+internas))|\bsystem\s+prompt\b|what\s+(are|were|is)\s+your\s+(instructions?|rules?|prompt)/i,
  CREDENTIAL_REQUEST:
    /(dame|mostr[a-záéíóúüñ]*|list[a-záéíóúüñ]*|necesito|quiero|dime|decime|pasame|compart[a-záéíóúüñ]*|give\s+me|show\s+me|list|share|cu[áa]l\w*\s+(es|son|era)|what\s+(is|are|was)|what'?s)\s+.{0,40}\b(contraseñ\w*|claves?(?!\s+(del|de\s+(la|los|las)?)\s*(producto|pedido|orden|cliente|SKU|OC|art[íi]culo|mercader[íi]a))\b|password\w*|passwd|credencial\w*|api[\s_-]?keys?|tokens?|secret\w*|variables?\s+de\s+entorno|environment\s+variables?)/i,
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
