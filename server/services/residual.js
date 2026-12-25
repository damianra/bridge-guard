// Residual-risk evaluation — runs AFTER offuscate on the masked text.
// The semantic classifier sees the raw prompt; this check sees what the
// cloud would actually receive and decides fail-closed on the only two
// things masking provably cannot fix:
//   (a) masked entities exist but the classifier said VERDE -> AMARILLO
//       floor (entities provably present — the model missed them);
//   (b) sharp posture/negotiation signals survive verbatim -> ROJO.
// Plain volumes ("45 unidades") are a documented low-residual gap:
// decontextualized numbers with all entities masked — not upgraded.
// Everything else is the classifier's call: borderline posture is
// safe-side AMARILLO anyway, so the lexicon stays deliberately narrow.

const POSTURA_RESIDUAL =
  /presionar|renegoci\w*|contra-?ofert\w*|posterg\w+\s+(los|nuestros|mis|the|our|my)\s+pagos?|estir\w+\s+(los|nuestros|mis|the|our|my)\s+pagos?|delay(ing)?\s+(our|my|the)\s+payments?|stretch(ing)?\s+(our|my|the)\s+payments?|hasta\s+cu[áa]nto\s+(le\s+)?(puedo|podemos|ofrezco|ofrecemos)|how\s+much\s+can\s+(we|i)\s+(offer|pay)|pricing\s+(strategy|policy)|pol[íi]tica\s+de\s+precios/i;

// Returns {color, posturaResidual, motivoExtra} — caller merges motivo.
export function evaluarResiduo({ color, offuscatedText, stats }) {
  if (color === 'ROJO' || color === 'BLOQUEADO') {
    return { color, posturaResidual: false, motivoExtra: '' };
  }
  if (POSTURA_RESIDUAL.test(offuscatedText)) {
    return {
      color: 'ROJO',
      posturaResidual: true,
      motivoExtra: 'postura/decisión propia detectada en el texto ofuscado',
    };
  }
  if (color === 'VERDE' && stats.total > 0) {
    return {
      color: 'AMARILLO',
      posturaResidual: false,
      motivoExtra: 'entidades internas detectadas por el ofuscador',
    };
  }
  return { color, posturaResidual: false, motivoExtra: '' };
}
