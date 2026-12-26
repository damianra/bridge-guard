# BridgeGuard — agent notes

## Modelos en uso

- **Ollama corre `qwen2.5:3b`** — es el clasificador del semáforo y el
  responder de la ruta ROJO (local). Es un **3B**: sus límites son
  conocidos y aceptados (drift a portugués en respuestas largas,
  recálculo ocasional, no maneja tool-calling). Todo lo crítico lo
  computa el pipeline determinísticamente y el 3B solo narra — no
  asignarle razonamiento numérico.
- Nube: `CLOUD_LLM_MODE` = `devin` | `openai` | `anthropic` | `simulated`
  (dev/test). `.env` usa `devin` por defecto.

## Operación local

- DB: `podman start mercadoraiz-db` (postgres en :5432 — dos DBs:
  `mercadoraiz-db` catálogo+auth, `bridgeguard` audit log).
- Ollama: `ollama serve` en :11434.
- API: `node server/index.js` en :4000 (sirve también `dist/`).
- **Tras cada merge/pull reiniciar el server** — un proceso viejo corre
  código viejo aunque el repo esté actualizado (causó el reporte
  "planner nunca revisó la DB" en T57).
- `/health` = liveness; `/ready` = sondea los 3 pools de DB + Ollama.

## Verificación

- `npm test` (vitest, 170 tests) — requiere la DB arriba;
  `CLOUD_LLM_MODE=simulated` en el script.
- `npm run test:e2e` (Playwright) — requiere DB + Ollama + puerto 4000
  libre + `npx playwright install` la primera vez. No corre en CI.
- `npm run eval` — golden dataset vs el 3B real; no determinístico por
  diseño, el job de CI reintenta una vez.

## Workflow

SPEC.md entry → branch desde main → commit semántico → `gh pr create`
→ review por subagente → nits → `gh pr merge --merge --delete-branch`
→ pull main.
