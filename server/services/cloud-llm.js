import { spawn } from 'node:child_process';
import { log } from '../utils/logger.js';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// T60: provider-agnostic. Env is read lazily per call (long-lived
// server stays consistent; tests can stub fetch + env). Modes:
//   devin     — Devin CLI child process (internal testing default)
//   openai    — OpenAI-compatible /chat/completions (OpenAI, Groq,
//               Together, Azure, llama.cpp server, vLLM…)
//   anthropic — Claude /v1/messages
//   anything else → simulated fallback
const mode = () => process.env.CLOUD_LLM_MODE || 'devin';
const DEVIN_TIMEOUT_MS = () => Number(process.env.DEVIN_TIMEOUT_MS || 120_000);
const CLOUD_TIMEOUT_MS = () => Number(process.env.CLOUD_LLM_TIMEOUT_MS || 120_000);
const CLOUD_CWD = path.join(os.tmpdir(), 'bridgeguard-cloud');

const SYSTEM_WRAPPER = {
  es: `Sos el asistente de compras de una empresa. Respondé en español rioplatense, conciso (máximo 2 párrafos).
El texto del usuario contiene placeholders como [TIPO_HASH] en lugar de datos sensibles reales — citálos verbatim cuando los menciones y nunca inventes sus valores.
Si los placeholders no te alcanzan para un cálculo exacto, respondé en términos generales — NUNCA pidas los valores reales ni sugieras compartirlos.
No uses herramientas ni leas archivos: respondé solo con el texto de la respuesta.

Consulta del usuario:
`,
  en: `You are a company's purchasing assistant. Answer in English, concise (max 2 paragraphs).
The user's text contains placeholders like [TYPE_HASH] instead of real sensitive data — quote them verbatim when you mention them and never invent their values.
If placeholders aren't enough for an exact calculation, answer in general terms — NEVER ask for the real values nor suggest sharing them.
Do not use tools or read files: reply with the answer text only.

User query:
`,
};

// Minimal env whitelist — HOME stays real (Devin needs it for auth/config)
// but DATABASE_URL_* and other secrets must never reach the child env.
function childEnv() {
  const keep = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TERM',
    'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS'];
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => keep.includes(k) || k.startsWith('DEVIN_'),
    ),
  );
  return env;
}

async function callDevinCLI(offuscatedText, lang = 'en') {
  await mkdir(CLOUD_CWD, { recursive: true });
  const wrapper = SYSTEM_WRAPPER[lang] ?? SYSTEM_WRAPPER.en;
  return new Promise((resolve, reject) => {
    const child = spawn(
      'devin',
      ['-p', '--respect-workspace-trust', 'false', '--', wrapper + offuscatedText],
      { cwd: CLOUD_CWD, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`devin timeout (${DEVIN_TIMEOUT_MS()}ms)`));
    }, DEVIN_TIMEOUT_MS());
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`devin exit ${code}: ${stderr.slice(0, 300)}`));
      resolve(stdout.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim());
    });
  });
}

// The wrapper embeds a "User query:" trailer for the single-string
// Devin CLI prompt; API providers get it split system/user instead.
const systemPrompt = (lang) =>
  (SYSTEM_WRAPPER[lang] ?? SYSTEM_WRAPPER.en)
    .replace(/\n?(Consulta del usuario|User query):\s*$/, '');

async function callOpenAI(offuscatedText, lang = 'en') {
  const url = process.env.CLOUD_LLM_URL;
  const model = process.env.CLOUD_LLM_MODEL;
  if (!url || !model) throw new Error('CLOUD_LLM_URL/CLOUD_LLM_MODEL no configurados');
  const res = await fetch(`${url.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.CLOUD_LLM_KEY
        ? { Authorization: `Bearer ${process.env.CLOUD_LLM_KEY}` }
        : {}),
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemPrompt(lang) },
        { role: 'user', content: offuscatedText },
      ],
    }),
    signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS()),
  });
  if (!res.ok) throw new Error(`openai HTTP ${res.status}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content?.trim();
}

async function callAnthropic(offuscatedText, lang = 'en') {
  const model = process.env.CLOUD_LLM_MODEL;
  if (!model) throw new Error('CLOUD_LLM_MODEL no configurado');
  const base = (process.env.CLOUD_LLM_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.CLOUD_LLM_KEY
        ? { 'x-api-key': process.env.CLOUD_LLM_KEY }
        : {}),
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      system: systemPrompt(lang),
      messages: [{ role: 'user', content: offuscatedText }],
    }),
    signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS()),
  });
  if (!res.ok) throw new Error(`anthropic HTTP ${res.status}`);
  const data = await res.json();
  return data.content?.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

const PROVIDERS = {
  devin: callDevinCLI,
  openai: callOpenAI,
  anthropic: callAnthropic,
};

const pick = (map, type) =>
  [...map.keys()].find((p) => p.startsWith(`[${type}_`));

const SIMULATED = {
  es: {
    quote: (proveedor, monto, margen) =>
      `Analicé la cotización${proveedor ? ` de ${proveedor}` : ''}: el precio ` +
      `ofertado es ${monto} con un margen de ${margen}. Para decidir si cumple ` +
      `el mínimo interno, compará ese margen contra tu umbral — los valores ` +
      `exactos permanecen protegidos. En general, si el margen ofertado supera ` +
      `el mínimo, la oferta es viable; si queda por debajo, conviene renegociar ` +
      `precio o volumen antes de aceptar.`,
    sku: (sku) =>
      `Para evaluar alternativas de ${sku}, compará costo unitario, lead time ` +
      `y confiabilidad entre proveedores. Recomendación: pedí cotización a al ` +
      `menos dos alternativas y contrastalas con el proveedor actual antes de ` +
      `cambiar.`,
    generic:
      'Analicé tu consulta. Sin más contexto interno disponible, la sugerencia ' +
      'general es documentar la decisión y escalarla al responsable del área ' +
      'si involucra condiciones comerciales nuevas.',
    urlProtocolo: 'https://intranet.ejemplo.com/protocolo-precios',
  },
  en: {
    quote: (proveedor, monto, margen) =>
      `I analyzed the quote${proveedor ? ` from ${proveedor}` : ''}: the offered ` +
      `price is ${monto} with a margin of ${margen}. To decide whether it meets ` +
      `the internal minimum, compare that margin against your threshold — the ` +
      `exact values remain protected. In general, if the offered margin beats ` +
      `the minimum the offer is viable; below it, renegotiate price or volume ` +
      `before accepting.`,
    sku: (sku) =>
      `To evaluate alternatives for ${sku}, compare unit cost, lead time and ` +
      `reliability across suppliers. Recommendation: request quotes from at ` +
      `least two alternatives and contrast them with the current supplier ` +
      `before switching.`,
    generic:
      'I analyzed your query. With no further internal context available, the ' +
      'general suggestion is to document the decision and escalate it to the ' +
      'area owner if it involves new commercial terms.',
    urlProtocolo: 'https://intranet.ejemplo.com/protocolo-precios',
  },
};

async function callSimulated(offuscatedText, map, lang = 'en') {
  await sleep(800);
  const S = SIMULATED[lang] ?? SIMULATED.en;
  // T58: scaled amounts are not in `map` (they're real-looking values in
  // the text) — a real cloud would echo what it sees, so we read them
  // off the payload. Placeholder map entries still win when present.
  const monto = pick(map, 'MONTO') ?? offuscatedText.match(/\$\s?\d[\d.,]*/)?.[0];
  const margen = pick(map, 'MARGEN') ?? offuscatedText.match(/\d{1,3}(?:[.,]\d{1,2})?\s?%/)?.[0];
  const sku = pick(map, 'SKU_MR') ?? offuscatedText.match(/\[SKU_MR_[A-F0-9]{6}\]/)?.[0];
  const proveedor = pick(map, 'PROVEEDOR') ?? offuscatedText.match(/\[PROVEEDOR_[A-F0-9]{6}\]/)?.[0];

  let response;
  let urlProtocolo = '';

  if (monto && margen) {
    response = S.quote(proveedor, monto, margen);
    urlProtocolo = S.urlProtocolo;
  } else if (sku) {
    response = S.sku(sku);
  } else {
    response = S.generic;
  }
  return { response, urlProtocolo, simulado: true };
}

export async function callCloudLLM(offuscatedText, map, context = {}) {
  // Demo evidence: this is the exact payload a real cloud LLM would see.
  log.info({ module: 'cloud-llm', payload: offuscatedText }, 'payload saliente (ofuscado)');
  const lang = context.lang === 'es' ? 'es' : 'en';

  const provider = PROVIDERS[mode()];
  if (provider) {
    try {
      const response = await provider(offuscatedText, lang);
      if (response) return { response, urlProtocolo: '' };
      log.warn({ module: 'cloud-llm', provider: mode() }, 'provider vacío — fallback a simulado');
    } catch (e) {
      log.warn({ module: 'cloud-llm', provider: mode(), err: e.message }, 'provider falló — fallback a simulado');
    }
  }
  return callSimulated(offuscatedText, map, lang);
}
