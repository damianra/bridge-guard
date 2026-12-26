import { defineConfig } from '@playwright/test';

// E2E smoke (T62) — optional gate for release demos, NOT part of CI.
// Requires: postgres up (podman start mercadoraiz-db) + Ollama up
// (ollama serve) — the classification path needs the real 3B.
// The webServer below builds dist/ and boots the production server.

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000, // 3B classification + simulated cloud can take a while
  retries: 1, // 3B nondeterminism (same reason eval is flaky)
  workers: 1, // serial — one Ollama serializes anyway
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4000',
    headless: true,
  },
  webServer: {
    command: 'npm run build && CLOUD_LLM_MODE=simulated node server/index.js',
    // /ready probes all 3 DB pools + Ollama; keeps polling on 503.
    url: 'http://localhost:4000/ready',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
