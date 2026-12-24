# BridgeGuard

Proof of concept of a **hybrid AI architecture with a data traffic light**.
BridgeGuard is a secure gateway between users and external LLMs: a local model
classifies each prompt on the original text, sensitive data is obfuscated before
anything can leave to the cloud, and responses are re-identified before display.

## How it works

```
prompt (raw)
  → 0. GUARD — regex threat detection + """ sanitization
  → 1. CLASSIFY — local Qwen 3B sees the ORIGINAL text (it never leaves)
       + flags malicious intent (injection, extraction, credentials)
  → 2a. BLOQUEADO → polite refusal, audited in consultas_log
  → 2b. RED or offline → local Qwen generates the answer with real context
  → 2c. GREEN/YELLOW → OBFUSCATE → cloud (Devin CLI) → RE-IDENTIFY
  → 3. persist to consultas_log + respond
```

- **VERDE** — generic query, safe for the cloud (still obfuscated, just in case).
- **AMARILLO** — business data that can be masked: goes to the cloud with
  `[TYPE_HASH6]` placeholders only.
- **ROJO** — strategic/confidential: never leaves; the local LLM answers.
- **BLOQUEADO** — prompt-injection/jailbreak/extraction attempt: refused and
  logged for audit (visible in the history panel).

The obfuscator masks emails, phones, SKUs (`MR#####`), purchase orders (`OC-###`),
amounts, margins, real supplier names and contacts loaded from the database.
The server logs the exact obfuscated payload that "would leave" to the cloud —
visible proof that no raw data leaks.

## Requirements

- **Podman** container `mercadoraiz-db` (postgres:16) — reused from the
  mercado-raiz project; provides 1,471 real products, 8 suppliers and real
  costs via `producto_proveedor`.
- **Ollama** with `qwen2.5:3b` installed (`ollama list` to check).
- Node.js 24+.

## Setup

```bash
podman start mercadoraiz-db   # postgres on :5432
ollama serve                  # local LLM on :11434
npm install
cp .env.example .env          # adjust if needed
npm run initdb                # creates the bridgeguard DB + consultas_log
npm run api                   # backend on :4000
npm run dev                   # frontend on :5173 (proxies /api)
```

Open http://localhost:5173 — the app requires login. It reuses the
`usuarios` table from the `mercadoraiz-db` database (same credentials
as mercado-raiz's seed):

| Email | Password dev | Rol | Historial |
|---|---|---|---|
| admin@mercadorai.com | `demo-admin-2026` | ADMIN | sees all queries |
| carlos.martinez@mercadorai.com | `demo-gerente-2026` | GERENTE | own queries only |
| maria.lopez@mercadorai.com | `demo-aprobadora-2026` | APROBADOR | own queries only |
| agente@mercadorai.com | `demo-agente-2026` | SERVICIO | own queries only |
| buyer@mercadorai.com | `demo-buyer-2026` | BUYER | own queries only |

Auth: 15-min access JWT in memory + rotating httpOnly refresh cookie
(`mr_refresh`, Path=/api/auth) with CSRF double-submit (`mr_csrf` +
`X-CSRF-Token` header). Login locks the account for 15 min after 5
failed attempts. Every query in `consultas_log` records `user_id`.

## Try it

Select product `MR00001` and paste:

```
Acabo de recibir este mensaje de Frescos del Sur SA: 'Hola Damian, el nuevo
precio será $1.450 por unidad, margen neto del 14.5%'. ¿Rompe nuestro mínimo
del 18%? ¿Qué proveedor alternativo tengo para MR00001?
```

- **Normal mode** → AMARILLO → the cloud receives only placeholders; the
  response comes back re-identified with real values.
- **Offline toggle on** → forced LOCAL route: local Qwen answers citing real
  alternative suppliers from `producto_proveedor`.
- Try a strategic prompt (credentials, global pricing strategy) → **ROJO** →
  never leaves.

## Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Vite dev server (:5173) |
| `npm run api` / `npm run dev:api` | Express gateway (:4000) |
| `npm run initdb` | Create `bridgeguard` DB + `consultas_log` (idempotent) |
| `npm run test` | Vitest suite |
| `npm run build` | Production build |

## Architecture

- **Frontend**: React + Vite + Tailwind + lucide-react
- **Backend**: Express gateway — classifier, local responder, cloud simulator,
  reversible obfuscator, audit logger
- **Databases** (same podman container, two pools):
  - `mercadoraiz-db` — read-only: productos, proveedores, producto_proveedor
  - `bridgeguard` — read-write: `consultas_log` audit table

## Known limitations

- Proper-name masking covers DB-loaded supplier/contact names plus a static
  list — production would need NER.
- The "cloud" is the installed Devin CLI (`devin -p`, neutral cwd +
  whitelisted env — `CLOUD_LLM_MODE=devin`, set `simulated` for the
  template fallback, which also kicks in on CLI error/timeout). The
  no-tools restriction is prompt-level, not enforced sandboxing.
- Ollama serializes generations by default (`OLLAMA_NUM_PARALLEL` to scale).
- `prompt_original` is stored in `consultas_log` for internal audit; the
  history API truncates it to 100 chars.
