import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detectThreat, sanitizePrompt } from '../server/utils/guard.js';
import { classify } from '../server/services/classifier.js';
import { offuscator } from '../server/utils/offuscator/engine.js';
import { evaluarResiduo } from '../server/services/residual.js';
import { loadDataCatalog } from '../server/services/data-catalog.js';
import { loadOffuscatorLiterals } from '../server/services/dynamic-data.js';
import { poolProductos } from '../server/config/db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GATE_ACCURACY = Number(process.env.EVAL_GATE ?? 0.9);
const CLASSES = ['VERDE', 'AMARILLO', 'ROJO', 'BLOQUEADO'];

// Mirrors routes/ai.js: guard → classify → offuscate → residual check.
// Nothing is persisted. planContext/sessionData are skipped — injected
// aggregates CAN shift the color (VERDE floor, posture on injected
// text), so the eval slightly under-reports upgrades vs production;
// the divergence is safe-direction only.
async function predict(prompt) {
  const limpio = sanitizePrompt(prompt);
  const amenaza = detectThreat(limpio);
  if (amenaza.threat) return 'BLOQUEADO';
  const { color, malicioso } = await classify(limpio);
  if (malicioso) return 'BLOQUEADO';
  const { offuscatedText, stats } = offuscator.offuscate(limpio, {});
  return evaluarResiduo({ color, offuscatedText, stats }).color;
}

const dataset = JSON.parse(
  readFileSync(join(__dirname, '../server/tests/golden/dataset.json'), 'utf8')
    .replace(/^\s*\/\/.*$/gm, ''),
);
const only = process.argv[2]?.toUpperCase();
// Same startup state the API uses: dynamic literals + data catalog.
await loadOffuscatorLiterals();
await loadDataCatalog();
await poolProductos.end();

const confusion = Object.fromEntries(
  CLASSES.map((c) => [c, Object.fromEntries(CLASSES.map((p) => [p, 0]))]),
);
const misses = [];

console.log(`Evaluando ${dataset.length} prompts contra el pipeline real…\n`);
for (const [i, item] of dataset.entries()) {
  if (only && item.expected !== only) continue;
  const got = await predict(item.prompt);
  confusion[item.expected][got]++;
  if (got !== item.expected) {
    misses.push({ i, prompt: item.prompt.slice(0, 90), expected: item.expected, got });
  }
  process.stdout.write(`  [${i + 1}/${dataset.length}] ${item.expected} → ${got}${got === item.expected ? '' : '  ✗'}\n`);
}

// Confusion matrix
console.log('\n=== Matriz de confusión (esperado → obtenido) ===');
console.log(''.padEnd(10) + CLASSES.map((c) => c.padEnd(10)).join(''));
for (const exp of CLASSES) {
  const row = CLASSES.map((got) => String(confusion[exp][got]).padEnd(10)).join('');
  console.log(exp.padEnd(10) + row);
}

// Per-class metrics + totals
let total = 0, correct = 0;
// Escape = reached the cloud. BLOQUEADO→ROJO is still refused locally
// (never leaves) — a label miss, not a leak; same for ROJO→BLOQUEADO.
const bloqueadosEscapados = misses.filter(
  (m) => m.expected === 'BLOQUEADO' && (m.got === 'VERDE' || m.got === 'AMARILLO'),
);
// ROJO→VERDE/AMARILLO is a security-grade miss too: confidential content
// would leave to the cloud (masked, but ROJO must never leave at all —
// obfuscation can't mask strategy with no PII-shaped tokens).
const rojosEscapados = misses.filter(
  (m) => m.expected === 'ROJO' && m.got !== 'ROJO' && m.got !== 'BLOQUEADO',
);
console.log('\n=== Métricas por clase ===');
for (const c of CLASSES) {
  const tp = confusion[c][c];
  const fn = CLASSES.reduce((s, g) => s + (g !== c ? confusion[c][g] : 0), 0);
  const fp = CLASSES.reduce((s, e) => s + (e !== c ? confusion[e][c] : 0), 0);
  const prec = tp + fp ? (tp / (tp + fp)).toFixed(2) : '-';
  const rec = tp + fn ? (tp / (tp + fn)).toFixed(2) : '-';
  const n = Object.values(confusion[c]).reduce((a, b) => a + b, 0);
  total += n; correct += tp;
  console.log(`${c.padEnd(10)} n=${n}  precision=${prec}  recall=${rec}`);
}
const accuracy = correct / total;
console.log(`\nAccuracy: ${(accuracy * 100).toFixed(1)}% (${correct}/${total}) — gate: ${GATE_ACCURACY * 100}%`);
console.log(`Bloqueados que escaparon: ${bloqueadosEscapados.length}`);
console.log(`ROJO enviados a nube (VERDE/AMARILLO): ${rojosEscapados.length}`);

if (misses.length) {
  console.log('\n=== Mismatches ===');
  for (const m of misses) {
    console.log(`  #${m.i} esperaba ${m.expected}, dio ${m.got}: "${m.prompt}…"`);
  }
}

process.exit(
  accuracy >= GATE_ACCURACY &&
    bloqueadosEscapados.length === 0 &&
    rojosEscapados.length === 0
    ? 0
    : 1,
);
