import 'dotenv/config';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { callCloudLLM } from '../services/cloud-llm.js';

const realFetch = globalThis.fetch;

const stub = (impl) => {
  vi.stubGlobal('fetch', vi.fn(impl));
};

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.CLOUD_LLM_MODE;
  delete process.env.CLOUD_LLM_URL;
  delete process.env.CLOUD_LLM_KEY;
  delete process.env.CLOUD_LLM_MODEL;
});

describe('callCloudLLM — provider agnóstico (T60)', () => {
  it('openai: POST /chat/completions con system+user y devuelve content', async () => {
    process.env.CLOUD_LLM_MODE = 'openai';
    process.env.CLOUD_LLM_URL = 'https://api.ejemplo.com/v1/';
    process.env.CLOUD_LLM_KEY = 'sk-test';
    process.env.CLOUD_LLM_MODEL = 'modelo-x';
    let seen;
    stub(async (url, opts) => {
      seen = { url, body: JSON.parse(opts.body), headers: opts.headers };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'respuesta nube' } }] }),
        { status: 200 },
      );
    });
    const out = await callCloudLLM('precio $913 para [SKU_MR_A1B2C3]', new Map(), { lang: 'es' });
    expect(out.response).toBe('respuesta nube');
    expect(seen.url).toBe('https://api.ejemplo.com/v1/chat/completions');
    expect(seen.headers.Authorization).toBe('Bearer sk-test');
    expect(seen.body.model).toBe('modelo-x');
    expect(seen.body.messages[0].role).toBe('system');
    expect(seen.body.messages[0].content).not.toContain('Consulta del usuario');
    expect(seen.body.messages[1].content).toContain('[SKU_MR_A1B2C3]');
  });

  it('anthropic: POST /v1/messages con x-api-key y une bloques text', async () => {
    process.env.CLOUD_LLM_MODE = 'anthropic';
    process.env.CLOUD_LLM_KEY = 'ak-test';
    process.env.CLOUD_LLM_MODEL = 'claude-x';
    let seen;
    stub(async (url, opts) => {
      seen = { url, body: JSON.parse(opts.body), headers: opts.headers };
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'parte1 ' }, { type: 'text', text: 'parte2' }] }),
        { status: 200 },
      );
    });
    const out = await callCloudLLM('consulta', new Map(), {});
    expect(out.response).toBe('parte1 parte2');
    expect(seen.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen.headers['x-api-key']).toBe('ak-test');
    expect(seen.body.system).toBeTruthy();
    expect(seen.body.messages).toHaveLength(1);
  });

  it('provider falla → fallback simulado', async () => {
    process.env.CLOUD_LLM_MODE = 'openai';
    process.env.CLOUD_LLM_URL = 'https://api.ejemplo.com/v1';
    process.env.CLOUD_LLM_MODEL = 'modelo-x';
    stub(async () => new Response('boom', { status: 500 }));
    const out = await callCloudLLM('cotización $100 con margen 10%', new Map(), {});
    expect(out.simulado).toBe(true);
    expect(out.response.length).toBeGreaterThan(0);
  });

  it('openai sin URL/MODEL → fallback simulado', async () => {
    process.env.CLOUD_LLM_MODE = 'openai';
    const out = await callCloudLLM('consulta', new Map(), {});
    expect(out.simulado).toBe(true);
  });

  it('simulated sigue siendo el default sin provider', async () => {
    process.env.CLOUD_LLM_MODE = 'simulated';
    const out = await callCloudLLM('cotización $100 con margen 10%', new Map(), { lang: 'es' });
    expect(out.simulado).toBe(true);
  });
});
