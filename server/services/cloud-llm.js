import { spawn } from 'node:child_process';
import { log } from '../utils/logger.js';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MODE = process.env.CLOUD_LLM_MODE || 'devin';
const TIMEOUT_MS = Number(process.env.DEVIN_TIMEOUT_MS || 120_000);
const CLOUD_CWD = path.join(os.tmpdir(), 'bridgeguard-cloud');

const SYSTEM_WRAPPER = `Sos el asistente de compras de una empresa. Respondé en español rioplatense, conciso (máximo 2 párrafos).
El texto del usuario contiene placeholders como [TIPO_HASH] en lugar de datos sensibles reales — citálos verbatim cuando los menciones y nunca inventes sus valores.
Si los placeholders no te alcanzan para un cálculo exacto, respondé en términos generales — NUNCA pidas los valores reales ni sugieras compartirlos.
No uses herramientas ni leas archivos: respondé solo con el texto de la respuesta.

Consulta del usuario:
`;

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

async function callDevinCLI(offuscatedText) {
  await mkdir(CLOUD_CWD, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawn(
      'devin',
      ['-p', '--respect-workspace-trust', 'false', '--', SYSTEM_WRAPPER + offuscatedText],
      { cwd: CLOUD_CWD, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`devin timeout (${TIMEOUT_MS}ms)`));
    }, TIMEOUT_MS);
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

const pick = (map, type) =>
  [...map.keys()].find((p) => p.startsWith(`[${type}_`));

async function callSimulated(offuscatedText, map) {
  await sleep(800);
  const monto = pick(map, 'MONTO');
  const margen = pick(map, 'MARGEN');
  const sku = pick(map, 'SKU_MR');
  const proveedor = pick(map, 'PROVEEDOR');

  let response;
  let urlProtocolo = '';

  if (monto && margen) {
    response =
      `Analicé la cotización${proveedor ? ` de ${proveedor}` : ''}: el precio ` +
      `ofertado es ${monto} con un margen de ${margen}. Para decidir si cumple ` +
      `el mínimo interno, compará ese margen contra tu umbral — los valores ` +
      `exactos permanecen protegidos. En general, si el margen ofertado supera ` +
      `el mínimo, la oferta es viable; si queda por debajo, conviene renegociar ` +
      `precio o volumen antes de aceptar.`;
    urlProtocolo = 'https://intranet.ejemplo.com/protocolo-precios';
  } else if (sku) {
    response =
      `Para evaluar alternativas de ${sku}, compará costo unitario, lead time ` +
      `y confiabilidad entre proveedores. Recomendación: pedí cotización a al ` +
      `menos dos alternativas y contrastalas con el proveedor actual antes de ` +
      `cambiar.`;
  } else {
    response =
      'Analicé tu consulta. Sin más contexto interno disponible, la sugerencia ' +
      'general es documentar la decisión y escalarla al responsable del área ' +
      'si involucra condiciones comerciales nuevas.';
  }
  return { response, urlProtocolo, simulado: true };
}

export async function callCloudLLM(offuscatedText, map, context = {}) {
  // Demo evidence: this is the exact payload a real cloud LLM would see.
  log.info({ module: 'cloud-llm', payload: offuscatedText }, 'payload saliente (ofuscado)');

  if (MODE === 'devin') {
    try {
      const response = await callDevinCLI(offuscatedText);
      if (response) return { response, urlProtocolo: '' };
      log.warn({ module: 'cloud-llm' }, 'devin vacío — fallback a simulado');
    } catch (e) {
      log.warn({ module: 'cloud-llm', err: e.message }, 'devin falló — fallback a simulado');
    }
  }
  return callSimulated(offuscatedText, map);
}
