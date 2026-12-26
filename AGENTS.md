# BridgeGuard — agent notes

## Models in use

- **Ollama runs `qwen2.5:3b`** — the semáforo classifier and the ROJO-route
  (local) responder. It's a **3B**: its limits are known and accepted
  (Portuguese drift on long outputs, occasional recomputation, no
  tool-calling). Everything critical is computed deterministically by
  the pipeline and the 3B only narrates — never assign it numeric
  reasoning.
- Cloud: `CLOUD_LLM_MODE` = `devin` | `openai` | `anthropic` | `simulated`
  (dev/test). `.env` defaults to `devin`.

## Local operation

- DB: `podman start mercadoraiz-db` (postgres on :5432 — two DBs:
  `mercadoraiz-db` catalog+auth, `bridgeguard` audit log).
- Ollama: `ollama serve` on :11434 (or container `bridgeguard-ollama`).
- API: `node server/index.js` on :4000 (also serves `dist/`).
- **Restart the server after every merge/pull** — a stale process runs
  stale code even when the repo is updated (this caused the
  "planner never checked the DB" report during T57).
- `/health` = liveness; `/ready` = probes all 3 DB pools + Ollama.

## Verification

- `npm test` (vitest, ~170 tests) — requires the DB up;
  `CLOUD_LLM_MODE=simulated` is baked into the script.
- `npm run test:e2e` (Playwright) — requires DB + Ollama + port 4000
  free + `npx playwright install` on first run. Not part of CI.
- `npm run eval` — golden dataset against the real 3B; nondeterministic
  by design, the CI job retries once.

## Workflow

SPEC.md entry → branch from main → semantic commit → `gh pr create`
→ subagent review → fix nits → **wait for user validation before
merging (or the user merges it)** → pull main.
