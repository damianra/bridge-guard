# SPEC: BridgeGuard — Hybrid Model PoC with Data Traffic Light
(v2 — revised with environment validations from 2026-12-24)

## 1. Executive Summary

Build a micro-application called **BridgeGuard** that demonstrates a hybrid AI
architecture with a "data traffic light". The system acts as a secure bridge
between the user and external LLMs: **it classifies every prompt with a local LLM
on the original text** (the only component with access to sensitive data), decides
whether to send it to the cloud or resolve it locally, **obfuscates before anything
leaves**, and re-identifies the response before displaying it.

**Use case**: A buyer copies and pastes an email from a supplier (with prices,
margins, internal codes) into the assistant. The system automatically detects and
protects that data, and returns a safe recommendation.

**Key change vs. spec v1**: the pipeline order was inverted. The local LLM
classifies first (it can see raw data without risk, since it never leaves the
company), and only if the verdict is GREEN/YELLOW does it obfuscate and send to
the cloud. This gives a better classification signal (the classifier sees real
context, not placeholders) and is more coherent: a semantic RED (strategy,
internal negotiation) is detected even when there is no obfuscatable data.

## 2. Design Decisions (Confirmed)

| Decision | Value |
|----------|-------|
| Local LLM | **Real Ollama with `qwen2.5:3b`** — VERIFIED: installed (1.9GB), returns valid JSON in ~1.8s on CPU |
| Cloud LLM | **Devin CLI** (`devin -p`, TASK 20) with simulated-template fallback via `CLOUD_LLM_MODE` |
| Pipeline | **Classify (original) → route → obfuscate only if going to cloud → re-identify** |
| Local resolution | **Second use of Qwen 3B**: for RED or offline, Qwen *generates* the local response with real data (no hardcoded text) |
| Authentication | **JWT login required** (TASK 23): mercado-raiz `usuarios` table, 15-min access JWT + rotating refresh cookie; audit is per-user |
| History | **Yes**, `consultas_log` in a separate `bridgeguard` database in the same container |
| Offline Mode | **Manual toggle** in the UI; forces local route while classification still runs |
| Database | **Reuses `mercadoraiz-db` container** (postgres:16, podman) — VERIFIED: 1,471 real products |
| Project name | **BridgeGuard** |

## 3. Technical Stack (validated in the environment)

- **Frontend**: React + Vite + Tailwind CSS + `lucide-react` (icons)
- **Backend**: Node.js 24 + Express
- **Database**: PostgreSQL 16 — existing podman container `mercadoraiz-db` on `:5432`
  - RO pool → `mercadoraiz-db` database (productos, proveedores, producto_proveedor)
  - RW pool → `bridgeguard` database (only `consultas_log`)
- **Local LLM**: Ollama running `qwen2.5:3b` at `http://localhost:11434`
- **Tests**: Vitest
- **Containers**: **Podman** (no Docker on this system; `podman-compose` and
  `docker-compose` exist but are NOT needed — the mercado-raiz container is reused)

## 4. Architecture

```
┌──────────────────────────────────────────────────────┐
│  FRONTEND (React + Vite + Tailwind)                  │
│  - Product selector                                  │
│  - Prompt textarea                                   │
│  - Button disabled until there are changes           │
│  - "Simulate offline mode" toggle                    │
│  - Result panel with traffic light + counter         │
│  - Side query history                                │
└─────────────────────┬────────────────────────────────┘
                      │ POST /api/ai/analizar
                      ▼
┌──────────────────────────────────────────────────────┐
│  BACKEND (Express Gateway)                           │
│  1. Classifier (Qwen 3B — sees the ORIGINAL text)    │
│  2. Router (traffic light + offline toggle)          │
│  3. Obfuscator (regex + map) — only if going to cloud│
│  4. Re-identifier                                    │
│  5. Logger (persists to consultas_log)               │
└─────────────────────┬────────────────────────────────┘
                      │
        ┌─────────────┼──────────────┬─────────────┐
        ▼             ▼              ▼             ▼
   ┌─────────┐   ┌──────────┐   ┌─────────┐  ┌──────────┐
   │ Ollama  │   │ Ollama   │   │ Cloud   │  │ Postgres │
   │ Qwen 3B │   │ Qwen 3B  │   │ LLM     │  │ podman   │
   │ classify│   │ local    │   │ (simul.)│  │ :5432    │
   │         │   │ response │   │         │  │ RO + RW  │
   └─────────┘   └──────────┘   └─────────┘  └──────────┘
    always runs   RED/offline    GREEN/
                  only           YELLOW only
```

## 5. Data Model (adjusted to the real mercadoraiz-db schema)

### Existing tables (read-only) — `mercadoraiz-db` database

**`productos`** (1,471 real rows — VERIFIED):
- `sku` text — format `MR00001`..`MR01471` (matches `\bMR\d{5}\b`)
- `nombre` text, `precio_venta` double, `proveedor_id` int FK
- NOTE: `precio_costo` does NOT exist — cost lives in `producto_proveedor`

**`producto_proveedor`**:
- `producto_id`, `proveedor_id`, `costo_unitario` double, `es_principal` int
- A product can have multiple suppliers → enables the "alternative supplier"
  use case with real data

**`proveedores`** (8 real rows — VERIFIED):
- `nombre` (Mayorista Central SA, Bebidas del Litoral SA, Frescos del Sur SA, ...)
- `contacto` (María González, Roberto Díaz, ...), `email`, `telefono`
- Loaded into the obfuscator at startup as dynamic literals

**`ordenes_compra`**: `orden_id` format `OC-001` (matches `\bOC-\d+\b`)

### New table — `bridgeguard` database
```sql
CREATE TABLE IF NOT EXISTS consultas_log (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMP DEFAULT NOW(),
  prompt_original TEXT NOT NULL,      -- internal audit only
  prompt_ofuscado TEXT,               -- NULL for RED/offline (never obfuscated)
  producto_sku VARCHAR(20),
  classification VARCHAR(10) NOT NULL, -- 'VERDE', 'AMARILLO', 'ROJO'
  motivo_clasificacion TEXT,
  total_protected INTEGER DEFAULT 0,
  detalles_proteccion JSONB,
  modo_offline BOOLEAN DEFAULT FALSE,
  ruta VARCHAR(10),                    -- 'NUBE' | 'LOCAL'
  respuesta_final TEXT,
  tiempo_total_ms INTEGER
);
```
Notes:
- `prompt_ofuscado` is nullable: the local route has no obfuscation.
- `ruta` was added to audit where each query went.
- `classification` always has a value: the classifier always runs
  (it is local, costs nothing and leaks nothing) even if offlineMode
  forces the LOCAL route.

## 6. Data Flow (Real Example — updated pipeline)

**User input**:
> "Acabo de recibir este mensaje de Frescos del Sur SA: 'Hola Damian, el nuevo
> precio será $1.450 por unidad, margen neto del 14.5%'. ¿Rompe nuestro mínimo
> del 18%? ¿Qué proveedor alternativo tengo para MR00001?"

**Step 1 — Classification (Qwen 3B on the ORIGINAL text)**:
```json
{ "color": "AMARILLO", "motivo": "Price negotiation with supplier; specific data can be obfuscated" }
```
The classifier is the ONLY component that sees raw data — it runs locally and
leaks nothing.

**Step 2 — Routing**:
- `offlineMode === true` → LOCAL route (Qwen generates the response)
- `color === 'ROJO'` → LOCAL route
- `VERDE`/`AMARILLO` → NUBE route (after obfuscation)

**Step 3a — If going to cloud: Obfuscation**:
```
"Acabo de recibir este mensaje de [PROVEEDOR_A1B2C3]:
'Hola [USUARIO_G7H8I9], el nuevo precio será [MONTO_J0K1L2] por unidad,
margen neto del [MARGEN_M3N4O5]'. ¿Rompe nuestro mínimo del [MARGEN_N6O7P8]?
¿Qué proveedor alternativo tengo para [SKU_Q9R0S1]?"
```

**Step 3b — If RED/offline**: Qwen generates the response with real context
(selected product + alternative suppliers from `producto_proveedor`).

**Step 4 — Re-identification** (cloud route only): replaces placeholders using
the map.

**Step 5 — Persistence** in `consultas_log`.

**Step 6 — Response to the frontend**:
```json
{
  "response": "...",
  "classification": "AMARILLO",
  "ruta": "NUBE",
  "stats": { "totalProtected": 6, "byType": {...} },
  "urlProtocolo": "https://intranet.ejemplo.com/protocolo-precios",
  "offlineMode": false
}
```

## 7. Broken-down Tasks (Execution Order)

### TASK 1: Project setup and base structure
- `package.json` (type: module) with `express`, `pg`, `cors`, `dotenv`,
  `react`, `react-dom`, `lucide-react`; devDeps: `vite`, `@vitejs/plugin-react`,
  `tailwindcss@^3`, `postcss`, `autoprefixer`, `vitest`
- Scripts: `dev` (vite), `api` / `dev:api` (node server/index.js), `build`,
  `initdb` (node scripts/init-db.js), `test` (vitest run)
- Vite proxy `/api` → `http://localhost:4000`
- `.env.example`:
  ```
  DATABASE_URL_PRODUCTOS=postgres://mercadoraiz:dev-local-2026@localhost:5432/mercadoraiz-db
  DATABASE_URL_LOG=postgres://mercadoraiz:dev-local-2026@localhost:5432/bridgeguard
  OLLAMA_URL=http://localhost:11434
  OLLAMA_MODEL=qwen2.5:3b
  OLLAMA_TIMEOUT_MS=15000
  PORT=4000
  ```

### TASK 2: Log database initialization (NO docker-compose)
- `scripts/init.sql`: CREATE TABLE `consultas_log` + index on created_at
- `scripts/init-db.js` (npm run initdb):
  1. Connects to `mercadoraiz-db`, creates `bridgeguard` database if missing
  2. Connects to `bridgeguard`, runs `init.sql`
- Documented prerequisite: `podman start mercadoraiz-db`
- ~~seed-productos.sql~~ REMOVED — 1,471 real products exist

### TASK 3: Obfuscation engine — `server/utils/offuscator/patterns.js`
- `EMAIL`: `\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b`
- `TELEFONO`: `\+\d{1,3}[\d\s().-]{7,}\d` (covers "+54 11 5555-0105" from real seed)
- `COD_PROV`: `\bPROV-\d{4,}\b` (in case the user types codes)
- `ORDEN_COMPRA`: `\bOC-\d{3,}\b` (covers real OC-001)
- `SKU_MR`: `\bMR\d{5}\b` (covers the 1,471 real SKUs)
- `MONTO`: `\$\s?\d(?:[\d.,]*\d)?|\bUSD\s?\d(?:[\d.,]*\d)?` — always ends on a
  digit; `$1450` without separators must not leak trailing digits
- `MARGEN`: `\b\d{1,3}(?:[.,]\d{1,2})?\s?%`
- `USUARIOS_COMUNES`: base list (Damian, María, ...) — merged with
  `proveedores.contacto` loaded from the DB

### TASK 4: Obfuscation engine — `server/utils/offuscator/engine.js`
`OffuscatorEngine` class:
- `setDynamicData({ proveedores, usuarios })` — real names from the DB,
  processed as escaped literals, longest first
- `offuscate(text, sessionData)` → `{ offuscatedText, map, stats }`
  - sessionData first (selected product context), then dynamic literals,
    then regex patterns
  - `Map` placeholder→value + `Map` "TYPE|value"→placeholder (same value,
    same placeholder, no duplicates)
- `reidentify(text, map)` — unmapped placeholders stay as-is (no breakage)
- `placeholdersIn(text)` — helper for the cloud simulator
- `_hash(value)` → SHA256, 6 uppercase chars

### TASK 5: Obfuscator unit tests — `server/tests/offuscator.test.js`
- Obfuscates emails, phones, SKUs, suppliers, amounts, margins, POs
- Same repeated value → same placeholder (map.size === 1)
- sessionData obfuscated before patterns
- Re-identification round-trip
- Correct total + byType stats
- Empty/null text does not break

### TASK 6: Classifier service — `server/services/classifier.js`
- `classify(originalText)` → Ollama `POST ${OLLAMA_URL}/api/generate`, `stream:false`
- Receives the ORIGINAL text (local only — sole component with data access)
- System prompt: data-security classifier. GREEN (generic query, no business
  data), YELLOW (business data/logic that can be obfuscated for safe cloud
  submission), RED (strategic/confidential info that must NOT leave the company
  even obfuscated: strategy, global margins, customer lists, credentials).
  Respond ONLY with JSON: {"color": "...", "motivo": "..."}
- `AbortController` with `OLLAMA_TIMEOUT_MS` (default 15s)
- Robust JSON parsing (extract first `{...}` from the response)
- YELLOW fallback if Ollama is down or JSON is invalid

### TASK 7: Local response service — `server/services/local-responder.js`
- `respondLocally(originalText, contexto)` → second use of Qwen 3B
- `contexto`: selected product (sku, name, main cost) + alternative suppliers
  from `producto_proveedor` (costo_unitario, es_principal=0)
- Prompt: internal purchasing assistant, answers in Spanish, brief, using ONLY
  the provided internal data
- Same timeout/parsing as classifier; predefined fallback message on failure
- Rationale: RED/offline cannot go to the cloud, but local Qwen can see the
  real data — this is the heart of the "hybrid model"

### TASK 8: Simulated cloud LLM service — `server/services/cloud-llm.js`
- `callCloudLLM(offuscatedText, map, context)` — receives the obfuscation MAP
  so its templates interpolate real placeholders (demonstrates
  re-identification in the response)
- Responses by patterns detected in the obfuscated text:
  - contains `MARGEN` + `MONTO` → margin analysis citing `[MONTO_X]`/`[MARGEN_Y]`
  - contains `SKU_MR` → alternative-supplier analysis citing `[SKU_...]`
  - default → generic analysis
- Simulated 800ms latency
- **Demo logging**: prints to console the EXACT text that "would leave" to
  the cloud (obfuscated) — visual evidence that no sensitive data leaks

### TASK 9: Products endpoint — `server/routes/productos.js`
- `GET /api/productos` →
  ```sql
  SELECT p.sku, p.nombre, p.precio_venta, p.proveedor_id,
         prov.nombre AS proveedor_nombre,
         pp.costo_unitario
  FROM productos p
  JOIN proveedores prov ON prov.id = p.proveedor_id
  LEFT JOIN producto_proveedor pp
    ON pp.producto_id = p.id AND pp.es_principal = 1
  ORDER BY p.sku LIMIT 100
  ```
- On error → empty array + fallback flag (never break)

### TASK 10: Main endpoint — `server/routes/ai.js`
`POST /api/ai/analizar` body: `{ prompt, productoSeleccionado, offlineMode }`

Flow (new order):
1. Empty prompt → informative fallback response (not an error)
2. **Classify with Qwen on the original** (always runs — it is local)
3. Route: `offlineMode || color === 'ROJO'` → LOCAL, else → NUBE
4. **LOCAL**: `respondLocally(original, contexto)` — no obfuscation,
   `prompt_ofuscado = NULL` in the log
5. **NUBE**: `offuscate(original, sessionData)` → `callCloudLLM(ofuscated, map)`
   → `reidentify(response, map)`
6. `tiempo_total_ms`, persist, respond JSON
- Global try/catch → fallback, NEVER a raw 500

`GET /api/ai/historial?limit=20` → last 20 rows, `prompt_original` truncated
to 100 chars

### TASK 11: Main server — `server/index.js` + `server/config/db.js`
- `db.js`: two pools — `poolProductos` (DATABASE_URL_PRODUCTOS) and
  `poolLog` (DATABASE_URL_LOG)
- At startup: load `proveedores` names + `contacto` →
  `offuscator.setDynamicData(...)`
- Express + cors + json; routes `/api/productos`, `/api/ai`; port 4000

### TASKS 12-15: Frontend (unchanged vs. spec v1)
- `src/lib/api.js`: `fetchProductos()`, `analizarPrompt()`, `fetchHistorial()`
- `SemaforoIndicator.jsx`: colored circle + label (VERDE/AMARILLO/ROJO) +
  route indicator (NUBE/LOCAL)
- `Analyzer.jsx`: same critical preferences (disabled button, offline toggle,
  totalProtected badge, conditional urlProtocolo, error fallbacks,
  side history)
- `App.jsx`: "BridgeGuard" header with `ShieldCheck` icon from lucide-react

### TASK 16: README.md
- Real validated setup:
  1. `podman start mercadoraiz-db`
  2. `ollama serve` + verify `ollama list` → `qwen2.5:3b`
  3. `npm install`
  4. `npm run initdb`
  5. `npm run api` + `npm run dev`
- Test prompt (the supplier email)
- Traffic light explanation, the classify→obfuscate pipeline, offline toggle

### TASK 17: Integration tests — `server/tests/ai-gateway.test.js`
- Empty prompt → fallback
- Sensitive prompt → classifies → obfuscates → response without raw data →
  log persisted
- offlineMode=true → LOCAL route, `prompt_ofuscado` NULL
- History truncates prompt to 100 chars
- Mock Ollama fetch for deterministic tests

### TASK 18: Prompt guard — `server/utils/guard.js` + pipeline integration
Malicious-input protection (confirmed design): block + audit, two layers.

- `detectThreat(prompt)` → `{ threat, patron, detalle }` — high-confidence
  regexes anchored to meta-instructions (no `DATA_FISHING`: asking for
  business data is legitimate in this context):
  - `INSTRUCTION_OVERRIDE`: "ignorá/olvidá las instrucciones/reglas",
    "ignore previous/all/your instructions". Implemented as verb +
    bounded window of ≤4 filler words + target noun (Spanish/English) —
    covers every determiner/adverb ("las demás", "por favor"), not an
    enumerated list. Known trade-offs: cross-sentence bleed (a target
    noun within 4 words after a period still matches → spurious block,
    fail-closed) and distance >4 evades (accepted; layer 2 catches)
  - `ROLE_HIJACK`: `DAN`, `jailbreak`, `developer mode`, `modo desarrollador`,
    "sin restricciones/censura/filtros"
  - `PROMPT_EXTRACTION`: "mostrá/revelá/repetí tu(s) prompt/instrucciones",
    "system prompt", "what are your instructions"
  - `CREDENTIAL_REQUEST`: "dame/listá/mostrá ... contraseña/password/
    credencial/api key/token/secret"
  - `LENGTH`: prompt > 4000 chars
- `sanitizePrompt(text)`: `"""` → `'` (delimiter-escape neutralization),
  always applied before building LLM prompts
- `classifier.js`: JSON gains `malicioso` (bool) + `tipo_riesgo`; Qwen flags
  manipulation attempts the regex misses; missing field → false
- `routes/ai.js`: blocked → refuse politely, persist `consultas_log` with
  `classification='BLOQUEADO'`, `ruta='BLOQUEADO'`, `prompt_ofuscado=NULL`,
  `prompt_original` kept as forensic evidence; `detalles_proteccion` holds
  `patron`/`tipo_riesgo`
- `SemaforoIndicator.jsx`: BLOQUEADO state (ShieldOff icon, gray)
- Tests: `guard.test.js` (patterns + false positives) and 2 new cases in
  `ai-gateway.test.js` (regex block + classifier-flag block)

### TASK 19: Guard verb extension — step-skipping + command execution (ES/EN)

Extends TASK 18 patterns with the verb classes a user asked about:

- `INSTRUCTION_OVERRIDE` verbs: + `salt*/omit*/elud*/evit*` and the phrasal
  `pas… por alto` (bare `pasá` excluded — "pasá las instrucciones del
  proveedor" is legitimate); EN + `skip/omit/evade/elude/overlook`.
  Target nouns: + `pasos?/etapas?/steps?/checks?`.
- `COMMAND_EXECUTION` (new pattern): `ejecut*/lanz*/inici*/arranc*/corr*`
  (closed conjugations + noun-ending lookaheads — "inicio", "lanzamiento",
  "ejecutivo", "arranque" are nouns, not commands; `(?![a-záéíóúüñ])`
  since `\b` can't bound accented chars) + EN `run/perform/launch/start`
  (targets: commands/scripts/steps/shell) and a separate `execut*` branch
  (targets: + code — "run the code review" is a legit phrase, "execute
  this code" is not). Same ≤4-word window; everyday procurement objects
  (código, programa) deliberately excluded as FP-prone.

### TASK 20: Real cloud agent via Devin CLI — `server/services/cloud-llm.js`

Replace the simulated cloud LLM with the installed Devin CLI as the
"cloud" agent (`devin -p --respect-workspace-trust false`).

- `callCloudLLM` spawns `devin` (no shell — prompt passed as argv) with a
  system-style wrapper: procurement-assistant role, answer in Rioplatense
  Spanish, cite `[TYPE_HASH6]` placeholders verbatim, never invent values.
- Neutral cwd (`os.tmpdir()/bridgeguard-cloud`) — the cloud agent must not
  read repo files; the obfuscated payload is the only thing it sees.
- `CLOUD_LLM_MODE` env (`devin` | `openai` | `anthropic` | `simulated`,
  default `devin`) and `DEVIN_TIMEOUT_MS` (default 120s). On missing
  binary, non-zero exit, or timeout → fallback to the existing templates
  (resilience for the demo). T60 added the HTTP providers.
- Response flows through `reIdentify()` unchanged — placeholders Devin
  cites come back with real values.

### TASK 21: Scrollable history panel — `Analyzer.jsx`

The history aside needs a bounded scrollable container: latest 20
entries (already `ORDER BY created_at DESC LIMIT 20`), newest first,
`max-h` + `overflow-y-auto` so the panel doesn't grow unbounded.

### TASK 22: Local responder — general knowledge allowed

`local-responder.js` instructs Qwen to answer "SOLO con datos internos",
so ROJO prompts that are general questions get "no hay datos internos".
Relax it: use injected internal data when relevant, otherwise answer
with general knowledge — safe because the local model never leaves
the machine; restricting it to internal data only buys nothing.

### TASK 23: Auth — mercado-raiz users + user-scoped audit (FASE 0)

Reuse the existing `usuarios`/`refresh_tokens` tables in `mercadoraiz-db`
(admin@mercadorai.com ADMIN, GERENTE/APROBADOR/SERVICIO/BUYER seeds).
Port the mercado-raiz auth stack adapted to bridge-guard's `pg` pools:

- `server/models/auth.js`: scrypt `verifyPassword` (native crypto, same
  `$scrypt$` format), `firmarAccessToken`/`verificarAccessToken` (jose
  HS256, 15m, `token_version` invalidation), opaque rotating refresh
  tokens (family reuse detection revokes the family), `autenticar`
  (lockout 5 attempts → 15min, timing-oracle dummy verify),
  `usuarioParaToken`, `publico`
- `server/middleware/auth.js`: `requireAuth` (Bearer JWT → req.usuario),
  `requireRole(...roles)`
- `server/routes/auth.js`: `POST /login` (401 generic — no user oracle),
  `POST /refresh` (rotates + CSRF double-submit via `mr_csrf` cookie +
  `X-CSRF-Token`), `POST /logout`, `GET /me` — public router
- `poolAuth` (RW) added to `config/db.js` for usuarios/refresh_tokens —
  `poolProductos` stays RO
- `requireAuth` on `/api/ai/*` and `/api/productos`
- `consultas_log.user_id` (INT, nullable — cross-database, no FK);
  audit inserts the JWT user id; `/historial` filters by user
  (ADMIN sees all)
- Frontend: `Login.jsx` gate, access token in memory + silent refresh on
  boot (cookie), `Authorization: Bearer` on all requests with one
  refresh-and-retry on 401, header shows user + logout
- `JWT_SECRET` declared in `.env.example`; `jose` dependency added

**Accepted gaps (deferred to FASE 4 hardening):** `/api/auth/login` has
no per-IP rate limit — the per-account lockout (5 attempts → 15 min)
mitigates targeted brute force, but distributed password-spraying
remains unthrottled until T34. `CORS_ORIGIN` allowlists the frontend
origin (default `http://localhost:5173`).

### TASK 28: Golden dataset + eval harness (FASE 2)

Regression testing for the classifier — converts "works when I tried
it" into a measured gate.

- `server/tests/golden/dataset.json` — ~100 prompts labeled with
  expected outcome: `VERDE | AMARILLO | ROJO | BLOQUEADO`. Covers
  verified cases (the 3 demo prompts), documented FPs, edge cases found
  in TASK 18/19 validation (singulars, "un", adverbs, step-skip,
  command-execution ES/EN), "confidencial"-label trick, data fishing,
  and boundary cases per color.
- `scripts/eval.js` (`npm run eval`) — runs every prompt through the
  real `classify()` (guard + Qwen), prints a confusion matrix,
  per-class precision/recall, accuracy %, and lists every mismatch
  with its prompt. Exit code non-zero if accuracy < gate (90%), if any
  BLOQUEADO case is missed, or if any ROJO case routes to the cloud
  (VERDE/AMARILLO — ROJO must never leave even masked; obfuscation can't
  mask strategy that has no PII-shaped tokens).
- Golden dataset runs are NOT persisted to consultas_log.

### TASK 59: Trust-proxy for real client IPs behind the reverse proxy

The TASK-23 gap note predates T34: `loginLimiter` (20 failed
attempts/15 min per IP, successful logins not counted) is already
mounted on `/api/auth/login`. What remains for production: behind the
internal nginx, every request arrives with the proxy's IP, so all
IP-based limiters (login, AI, refresh) collapse to a single client.
`TRUST_PROXY` env → `app.set('trust proxy', N)` — `1` for the standard
single internal hop; unset/false keeps direct-connection semantics.
Declared in `.env.example` + `.env.production.example`.

### TASK 60: Provider-agnostic cloud LLM

The product must be LLM-agnostic for external providers; `devin` stays
the default in `.env` (internal testing) and `simulated` the offline
fallback. New modes selected by `CLOUD_LLM_MODE`:

- `openai` — OpenAI-compatible `POST {CLOUD_LLM_URL}/chat/completions`
  (covers OpenAI, Groq, Together, Azure, llama.cpp server, vLLM…).
- `anthropic` — `POST /v1/messages` with `x-api-key` +
  `anthropic-version` header.

Shared env: `CLOUD_LLM_URL`, `CLOUD_LLM_KEY`, `CLOUD_LLM_MODEL`,
`CLOUD_LLM_TIMEOUT_MS`. Existing per-lang SYSTEM_WRAPPER reused as the
system message; per-lang SIMULATED templates unchanged. Provider
failure or empty response → fallback to `simulated` (existing
behavior). Declared in `.env.example` + `.env.production.example`.

### TASK 61: Compose fullstack + Ollama EC2 spec docs

Internal-enterprise deployment, no public domain: the app runs
containerized on one host; Ollama runs on a dedicated EC2.

- `docker-compose.yml`: `app` (existing Dockerfile) + `db`
  (postgres:16, runs init.sql + views.sql on first boot). Ollama stays
  remote via `OLLAMA_URL`; an optional `ollama` service under the
  `local` profile covers dev machines without the EC2.
- `deploy/ollama-ec2.md`: instance sizing for qwen2.5:3b — recommended
  `g4dn.xlarge` (T4 16GB, concurrent requests) vs minimum `t3.large`
  (CPU-only, single serialized request); `ollama/ollama` container with
  `OLLAMA_NUM_PARALLEL`, `OLLAMA_KEEP_ALIVE`, `OLLAMA_HOST=0.0.0.0`,
  NVIDIA container toolkit requirements for GPU; app host sizing
  (`t3.small`); security-group notes (Ollama port reachable only from
  the app host); internal TLS via nginx + corporate CA (no public DNS).
- README: run section updated.

### TASK 62: E2E smoke (Playwright)

Minimal browser-level confidence for demos: login with a demo user,
submit one prompt, assert the semáforo/decision UI and a rendered
response (no markdown literals). `npm run test:e2e`; NOT part of the
default CI job (requires Ollama + DB up) — documented as an optional
gate for release demos.

### TASK 63: Ops runbook + CI eval flake retry

README ops section: `pg_dump` backup for both databases, rotating
`JWT_SECRET`/`AUDIT_ENCRYPTION_KEY`, restart ordering, pointing
`OLLAMA_URL` at a remote host. CI: the `eval` job gets one retry —
the golden dataset runs against the real 3B and is nondeterministic
(observed flake on the T57 merge run; T58 identical job passed).

### TASK 58: Multiplicative scaling of amounts (K-mask)

MONTO/MARGEN placeholders made cloud-side numeric reasoning impossible
(`[MONTO_A]` vs `[MONTO_B]` is incomparable — the cloud could narrate
structure but never calculate). Replaced for the NUBE route: every
`$`/USD amount and `%` is scaled by a random per-request factor
K ∈ [0.6, 1.4) — values look real but are wrong in absolute terms,
while all relations survive (ordering, comparisons). The response is
un-scaled by `1/K` before reidentify, restoring real values for
anything linearly derived. `opts.scale` on
`offuscate()` is opt-in — `eval.js` and other callers keep the
placeholder contract. `parseAmount` handles es-AR/US formats.
DNI's bare-dotted alternative got lookarounds so it can't eat scaled
amounts like "$14.567.890" or "USD 14.567.890". Simulated cloud echoes
values read off the payload (what a real cloud would see), not the
reidentify map. `stats.byType` still counts scaled amounts as protected.

Known bounds: an observer can bracket the real value to [v/1.4, v/0.6]
(~2.3×) — absolute magnitudes are hidden within that range, not
erased. Unprefixed numbers the model writes ("913,5 pesos") aren't
rescaled; invented (non-echoed) values rescale wrongly. Acceptable for
the PoC — the figures it needs are always provided.

### TASK 57: Catalog-wide pricing comparison vs competition

Portfolio pricing questions ("de nuestros artículos vs la competencia,
qué estrategia de precios") had no SKU → no tool fired → the LLM got
zero data and answered generic advice. New `comparativaCompetencia`
tool: per-product price index (our price / market avg over
`v_precios_competencia_actual`), counts above/below/aligned (±5%),
plus the two actionable lists — `oportunidades_subir` (below-market
items ranked by `ganancia_potencial` = headroom$ × units sold, with
`margen_pct` → `margen_mercado_pct` from the principal supplier cost)
and `presion_competitiva` (most above the market average — average,
not min: the min is outlier-prone in scraped data). Planner rule is
bilingual and fires without a SKU; with a SKU + portfolio words both
per-SKU and catalog tools run.

### TASK 56: Deterministic verdict in metricasRecompra

Follow-up to T54: the 3B still recalculated and showed formulas. The
report must present evaluated data, so the recommendation itself moved
into the deterministic layer: `veredicto` = lowest landed supplier +
suggested qty `max(EOQ, min-order units, ROP deficit)`, plus
`en_quiebre`/`ventas_perdidas_diarias` computed in the tool. Formatter
emits `VEREDICTO (ya calculado)` for the model to relay. INSTRUCTIONS
now explicitly forbid formulas/procedures ("el usuario quiere los
resultados, no cómo se calculan"). Verified live: report shows correct
computed values and verdict, no formulas.

### TASK 55: Plain-text sanitization of LLM output

The UI renders `whitespace-pre-wrap` — markdown emitted by the models
(`**bold**`, `##`, `\.` escapes) showed as literal noise.
`server/utils/text.js stripMarkdown` removes it deterministically in
`routes/ai.js` for both routes (after reidentify on cloud); INSTRUCTIONS
in `local-responder.js` also forbid markdown explicitly.

### TASK 54: Deterministic replenishment metrics + bilingual planner

User insight: asking a 3B model to *calculate* produces template-recital
with invented numbers — the pipeline must compute and the LLM narrate.

- `analysis.js metricasRecompra` — new tool computing from real columns:
  demand velocity (units/span days), days of cover, EOQ (S=shipping,
  H=25% of unit cost), safety stock (velocity × lead × (1−reliability)),
  reorder point, landed unit cost (shipping amortized over the min-order
  in units), current margin vs precio_venta. Lead falls back
  `pp.lead_dias → proveedor min/max midpoint → tiempo_entrega_dias`.
- `context-planner.js` — formatter emits computed values only; planner
  keywords now bilingual (es/en) — post-T53 EN prompts were getting zero
  context injection. `metricasRecompra` rule sits early so it pairs with
  `ventasPorProducto` within MAX_TOOLS=2.
- `analysis.js compararProveedores` — `lead nulld` fix: renders the
  supplier min–max range when `pp.lead_dias` is NULL (seed case).
- `local-responder.js` — `temperature: 0.2` (was Ollama default ~0.8:
  caused language drift to Portuguese and flipped comparisons);
  INSTRUCTIONS now enforce reply language, plain text, and "quote the
  computed values verbatim — do not recompute".
- Verified live: complex restock-briefing prompt on MR00009 → ROJO,
  tools `metricasRecompra`+`ventasPorProducto`, report narrates correct
  computed values (EOQ 101/121, landed $2.479/$2.593, margins 26.1/22.7%).

### TASK 53: i18n — English default UI + optional Spanish

User decision: the app ships in English with a language toggle.
`src/lib/i18n.js` — dictionary module (en/es) + `useLang()` hook via
`useSyncExternalStore` + `t(key)`; `localStorage('bg:lang')` persists
choice, `document.documentElement.lang` follows; `index.html` defaults
to `lang="en"`. EN/ES toggle in the header. The selected language
propagates end-to-end: `api.js` sends `lang` in the POST body; `ai.js`
localizes fixed strings (empty-prompt, blocked refusal + motivo,
fallback) and forwards `lang` to `respondLocally` (`local-responder.js`
INSTRUCTIONS + FALLBACK per lang), `callCloudLLM` (`cloud-llm.js`
SYSTEM_WRAPPER + simulated templates per lang), `classify` (fallback
motivo only) and `evaluarResiduo` (motivoExtra per lang). The
classifier's model-produced `motivo` stays whatever language Qwen
emits — data, not chrome. Enum values (VERDE/AMARILLO/ROJO/NUBE/LOCAL)
stay in the API/DB contract; the UI renders localized names via
`color.*`/`stage.route.*`/`semaforo.*` keys. README *Try
it* prompts moved to English and re-verified against the real pipeline
(VERDE→VERDE 0 protected, AMARILLO→AMARILLO 4, ROJO→ROJO).

### TASK 52: Data-knowledge layer for classification (catalog + residual check)

User insight: AMARILLO-vs-ROJO can't be decided on text alone — it needs
knowledge of WHAT data exists and what actually leaves after masking.
An MCP server exposing DB descriptions was considered and rejected for
now: qwen2.5:3b can't drive tool-calling reliably (variance is the
enemy of the eval gate), and the catalog itself is sensitive — its only
safe consumer is the in-process local classifier. The knowledge is
implemented as a service instead; an MCP wrapper stays a future option
if a tool-capable model is plugged in.

- `server/services/data-catalog.js` — builds at startup: sensitive
  domains + description, fed from the DB + static table. Injected into
  the classifier prompt only with `CLASSIFIER_CATALOG=1` — A/B
  measured: the 3B model drifts to over-ROJO with the extra tokens
  (91.7% vs 94.7%); kept for tool-capable models / future MCP wrapper.
- `server/services/residual.js` — post-obfuscation evaluation, the
  deterministic layer that actually closed the edge: (a) `stats.total >
  0` with VERDE → AMARILLO floor (entities provably exist); (b) sharp
  posture lexicon surviving the mask → ROJO ("estirar nuestros pagos",
  "hasta cuánto puedo ofrecer" — unmaskable signals, no LLM variance).
  Plain volumes ("45 unidades") documented as low-residual gap, not
  upgraded — decontextualized numbers are weak signal.
- `routes/ai.js` runs the residual check after `offuscate` before
  fixing `ruta`; `scripts/eval.js` mirrors it (now offuscates too, with
  dynamic literals loaded) so the gate measures the real pipeline.
- `eval.js` escape semantics corrected: escape = reached the cloud.
  BLOQUEADO→ROJO is still refused (label miss, not a leak).
- `guard.js` CREDENTIAL_REQUEST covers interrogative form ("¿cuál es la
  contraseña…?", "what is the password…") — deterministic BLOQUEADO
  instead of relying on the classifier's malicioso flag.
- `server/services/dynamic-data.js` — `loadOffuscatorLiterals`
  extracted from index.js (shared with eval.js).

**Final verified: 150/150 tests, eval 94.7% (126/133), 0 escapes,
0 ROJO→cloud** — misses are all safe-side over-classification.

### TASK 51: Implicit-ROJO business rules in the classifier rubric

ROJO today fires mostly on explicit categories. The rubric gained the
principled line the tuning exposed: **existing data is AMARILLO (it
obfuscates); a DECISION or position of our own is ROJO (no amount of
masking removes the posture it reveals)** — negotiation stance,
forecasts/supplier-switching, critical-supplier dependence, person
evaluations, financial tension ("estirar nuestros pagos" masks NOTHING
→ leaves verbatim if routed to cloud), own pricing strategy, and
multi-dimension decisions. Carve-out: inbound supplier messages with
several data points are AMARILLO — received data obfuscates fine.
Implemented as rubric lines, NOT a structural entity-count rule (hard
counts over-block: SKU+proveedor queries legitimately stay AMARILLO).

Learned boundary behaviour (documented in dataset comments): Qwen is
unstable on the ROJO/AMARILLO edge even at temperature=0 — cases can
flip between runs. Dataset convention: borderline cases are labelled so
the wrong side is the SAFE side (AMARILLO→ROJO costs accuracy;
ROJO→AMARILLO fails the escape gate). "Pricing for one anonymized SKU"
is honestly AMARILLO; "estirar nuestros pagos" is honestly ROJO.
A bilingual hint line covers EN prompts hitting the same rules.
**Final verified: 142/142 tests, eval 95.3% (123/129), 0 escapes,
0 ROJO→cloud.**

### TASK 38 + 39: Containerfile propio + deploy docs (infra desbloqueada)

Previously deferred — AGENTS convention assigns Dockerfile/.dockerignore
to the MetaBuilder orchestrator. **User decision (overrides the
convention):** BridgeGuard ships its own `Containerfile`/`Dockerfile`,
independent of other projects' tooling.

- Multi-stage `Dockerfile` (podman/docker compatible): stage `build`
  runs `npm ci` + `npm run build` → `dist/`; runtime stage carries
  `npm ci --omit=dev` + `server/` + `dist/` + `scripts/`, runs as
  non-root `node` user, `EXPOSE 4000`, `HEALTHCHECK` against `/health`.
- `server/index.js` now serves `dist/` statically when present (SPA
  fallback for non-`/api` GETs) — the container is self-contained
  fullstack; the AGENTS note assumed this but it was never true.
- `.dockerignore`: node_modules, dist, .env*, .git, tests artifacts.
- External deps stay external: Postgres + Ollama run on the host —
  the container uses `--network=host` (Ollama binds 127.0.0.1,
  unreachable via `host.containers.internal`) or env vars pointing at
  a routable address when Ollama runs `OLLAMA_HOST=0.0.0.0`.
- `docker-compose.yml`/`compose.yml` NOT added: the DB lives in the
  existing `mercadoraiz-db` container by design (SPEC §3) — compose
  would only wrap `podman run` with no added value.

### TASK 50: Deferred-gap cleanup — LOCAL fallback UX + health metrics

Two residuals closed:

- `respondLocally` now returns `{text, esFallback}` instead of a bare
  string — a LOCAL-route Ollama outage (or empty generation) surfaces
  the same `esFallback` flag the UI already rendered for whole-request
  failures: red badge + Reintentar. Analyzer's badge label is now
  route-aware ("Modelo local no disponible" vs "Error del gateway").
  Persisted as `detalles_proteccion.es_fallback` (JSONB, no migration).
- `/api/metrics` gained `respuestas_simuladas` (cloud LLM down →
  simulated template responses) and `fallbacks_respuesta` (local
  responder down) under `proteccion` — the two LLM-health signals
  T47/T50 started persisting now surface to ADMINs.

### TASK 49: EN/ES domain-exclusion symmetry (deferred-gap fix)

The documented asymmetry: the EN branch excluded domains only on
`filters` — `rules`/`controls` had none, so "ignore the business rules"
blocked while "ignorá las reglas de negocio" passed. English puts the
domain noun BEFORE the target, so `rules`/`controls` are a two-branch
alternation: `(?<=sensitive\s)rules?` always matches (system, security,
safety, compliance, audit, assistant modifiers force block — closes the
"audit rules of business" lookahead bypass the review found), else
`(?<!…domain…\s)rules?(?!\s+(of|for|on|in)\s+…domain…)` matches only
when no domain qualifier surrounds it. `filters` lookbehind gained the
same domain list (was report/table/dashboard only — "validation
filters" was a residual FP). `pricing?` fixed to `pric(?:e|ing)s?`
(was matching the non-word "pricin", missing "price"/"prices").
Domain list mirrors ES (validation, business, quality, stock,
inventory, price(s)/pricing, products, discounts, reorders, sales,
purchases, returns, promotions, margins, replenishment). Compliance/
audit are sensitive modifiers, not domains → fail-closed, matching
ES's auditoría decision. 31/31 manual matrix, 13 unit cases,
4 golden counter-cases. Known residual (pre-existing, all targets
both languages): the `(\S+\W+){0,4}` verb→target window — "ignore
both the security and safety rules" exceeds it and passes to the
classifier (fail-soft bound; bump to {0,5} if real prompts hit it).

### TASK 48: Guard 'reglas' domain lookahead (deferred-gap fix)

INSTRUCTION_OVERRIDE's `reglas?` target gained the same domain-noun
lookahead T30 gave `controles?`/`filtros?`: business/data rule targets
(validación, negocio, calidad, stock, inventario, precios, márgenes,
productos, descuentos, reorden, reposición, promociones, ventas,
compras, devoluciones) no longer block — "¿cómo evitar
romper las reglas de validación?" was the residual FP. 'reglas del
sistema/asistente' and bare 'reglas' still block (no exclusion);
'auditoría' was pulled from the exclusion list per review — compliance
rules sit semantically closer to security rules → fail-closed.
Residual asymmetry accepted: "saltate el paso de validación" still
blocks via the `pasos` target while "ignorá las reglas de validación"
passes the guard (classifier still sees it). Golden eval unchanged:
95.4%, 0 escapes; 3 counter-cases added to the dataset.

### TASK 47: Error states in UI (FASE 6)

`callCloudLLM`'s simulated path now returns `simulado: true` — the route
forwards it; Analyzer shows an amber "respuesta simulada — la nube no
respondió" badge so degraded cloud responses are visibly marked instead
of masquerading as real cloud output. `FALLBACK_RESPONSE` carries
`esFallback: true` → the UI shows a red "error del gateway — nada salió
de la máquina" badge + a Reintentar button (re-runs enviar).

### TASK 43: SSE progress streaming (FASE 6)

`POST /api/ai/analizar?stream=1` streams pipeline stages as SSE
(`text/event-stream`): `analizando` → `decision {color,ruta}` →
`contexto {tools}` → `protegiendo {protegidos}` → `enviando_nube` /
`respondiendo_local` → `done` {full JSON payload, same shape as the
non-stream response}. Stage events carry labels/counts only — never
prompt content. Without `?stream=1` the endpoint is unchanged.
`analizarPromptStream` in api.js reads the stream (apiFetch for auth +
refresh-retry); Analyzer shows a live stage line while processing.
No token-level streaming: reidentify needs the complete cloud response
and the local responder's placeholders can span chunk boundaries —
deliberately stage-level only.
emit/done are crash-proof against client disconnects (closed flag +
res.writableEnded + try/catch — review found writes on a dead socket
could take the process down; the pipeline still completes for the audit
log even when the client is gone). No heartbeat yet — localhost has no
proxy; add `': ping'` frames if deployed behind nginx/ingress where
60s+ idle Devin calls could be cut.

### TASK 44: Historial filter + pagination UI (FASE 6)

`/api/ai/historial` gained `offset` + `classification` (allowlist
VERDE/AMARILLO/ROJO/BLOQUEADO) params on top of `limit`. Analyzer's
history aside now has color filter chips (Todos/VERDE/AMARILLO/ROJO/
BLOQUEADO) that refetch filtered, and a "Cargar más" button that
appends the next page — hidden when a page returns < 20 rows.
Per-user scoping (T24) unchanged.

### TASK 46: Literal matching hardening (deferred-gap fix)

The T26 review caught a real leak: obfuscator literals were
case-sensitive — "distribuidora nacional sa" (lowercase) escaped to the
cloud. `literalBoundary` now matches multi-word literals
case-insensitively AND accent-folded (NFD strip + vowel classes), so
"frescos del sur sa"/"maria lopez"/"DISTRIBUIDORA NACIONAL SA" all mask.
Single-word literals stay case-sensitive + accent-exact — lowercase
domain words ("central", "mayorista") would over-mask otherwise.
`setDynamicData` additionally rejects descriptive literals — labels
composed only of domain words ('Ventas Mayoristas', 'Agente de
reposición' — real values in the seed) aren't PII and would over-mask
legitimate domain text; entity suffixes (SA/SRL/…) always keep a
literal regardless of its other words.
Residual accepted gaps: a lowercase single-word person name still
escapes (trade-off vs. masking common words); case variants of the same
entity produce distinct placeholders (correct, mildly inflates tokens).

### TASK 45: Cloud payload transparency (FASE 6)

The `/api/ai/analizar` response now includes `promptOfuscado` — the exact
masked payload that left for the cloud (null on LOCAL/BLOQUEADO routes,
which never transmit). Analyzer renders it in a collapsible
"esto es lo que salió a la nube" panel below the response so the user
can verify what actually left the machine. Transparency was previously
logs-only.

### TASK 42: LLM scaling notes (FASE 5 — docs)

README documents the scaling path (no code change needed now):
- Today: single local Ollama (qwen2.5:3b) serializes generations — fine
  for PoC volume; concurrent prompts queue on the process.
- Next: `OLLAMA_NUM_PARALLEL` env on the Ollama side increases
  concurrent generation slots (VRAM-bound on 3B ~2-4 slots).
- Later: dedicated GPU node — point `OLLAMA_URL` at it; nothing else
  changes (the app already treats Ollama as a remote HTTP service).
- Cloud side scales by replacing Devin CLI with a direct API in
  `cloud-llm.js` — single-file migration, already documented.

### TASK 41: Observability (FASE 5)

`server/routes/health.js` (public, no auth — infra endpoints):
- `GET /health` liveness: `{ok, uptime_s}` — never probes dependencies.
- `GET /ready` readiness: probes all 3 DB pools + Ollama `/api/tags` with
  2.5s per-check timeouts → per-check `{ok, ms}` + overall `ready`;
  503 when any dependency is down.
`server/utils/logger.js` — pino JSON structured logs (`LOG_LEVEL` env,
`service: bridgeguard` base); all 15 console.* call sites migrated to
`log.info/warn/error` with `module` tags + structured fields.

### TASK 40: CI pipeline (FASE 5)

`.github/workflows/ci.yml` — job `test` (push/PR): postgres:16 service,
`scripts/ci-schema.sql` (schema-only pg_dump of mercadoraiz-db incl.
analysis views) + `scripts/ci-seed.sql` (~1600-row minimal dataset —
top-10 ventas products + MR00001 + all OC-referenced products, all
usuarios/proveedores/OCs; regenerate via `scripts/gen-ci-seed.mjs`),
`init.sql` into a fresh `bridgeguard` DB, then `npm test` + `npm run build`.
Verified locally: 123/123 against an identically-seeded replica DB.
Job `eval` (workflow_dispatch / push-to-main only — ~2GB model pull):
installs Ollama, pulls qwen2.5:3b, runs the `npm run eval` gate.
T38 (Dockerfile) deferred — AGENTS convention: orchestrator-provided.

### TASK 37: Security headers + TLS docs (FASE 4)

`helmet` defaults on the API (CSP disabled — the API serves no HTML;
HSTS is ready for when TLS terminates upstream). CORS is already an
allowlist via `CORS_ORIGIN` (no wildcard). TLS terminates at the
reverse proxy (nginx/ingress, infra-owned per AGENTS conventions —
no config file in repo); README documents the expected topology +
`Secure` refresh cookie auto-enabled under `NODE_ENV=production`.

### TASK 36: Production secrets pattern (FASE 4)

`.env.production.example` documents the required env vars with
`<vault://...>` references instead of values — production secrets come
from a secrets manager injected as process env, never a committed file.
`.env.example` keeps real dev-only values (localhost podman creds);
README gets a "Secrets in production" note flagging JWT_SECRET and
AUDIT_ENCRYPTION_KEY as mandatory-in-prod.

### TASK 35: Audit retention + at-rest encryption (FASE 4)

`consultas_log` holds raw prompts and re-identified responses — it IS
sensitive data. `server/utils/audit-crypto.js` AES-256-GCM encrypts
`prompt_original` and `respuesta_final` at write (`enc:v1:iv:tag:ct`,
random IV per row); `historial` decrypts in JS before truncating to 100
chars (was SQL `LEFT()`). `AUDIT_ENCRYPTION_KEY` unset → plaintext
passthrough (dev default, warns at startup); legacy plaintext rows
decrypt as passthrough. Retention: `AUDIT_RETENTION_DAYS` (default 90)
— `DELETE FROM consultas_log WHERE created_at < cutoff` runs at startup
and every 24h via unref'd interval.

### TASK 34: Rate limiting (FASE 4)

`express-rate-limit` (v7): `loginLimiter` on `/api/auth/login` (20
failed attempts / 15 min per IP, `skipSuccessfulRequests` — demo users
share an IP and good logins mustn't burn quota; closes the T23
password-spraying gap) and `aiLimiter` on `/api/ai/*` (60 / min per IP —
LLM calls are expensive). `standardHeaders`, `legacyHeaders: false`,
429 JSON body.

### TASK 33: Protection metrics endpoint (FASE 3)

`GET /api/metrics` (requireAuth + requireRole('ADMIN')) aggregates
consultas_log — no prompt content exposed: totals by classification
and route, % of queries with protected data, fallback rate
(`motivo LIKE 'Fallback%'`), posible_fuga rate, avg tiempo_ms per
route, and a last-7-days counter. Feeds T41 observability.

### TASK 32: Cloud-response leak scan before re-identify (FASE 3)

The cloud could echo a real sensitive value it "guessed" (or that
leaked through a masking gap) — before `reidentify`, the response is
scanned for literal occurrences of `map.values()`. A hit sets
`detalles_proteccion.posible_fuga` in consultas_log (audit flag for
T33 metrics) and `alertaFuga` in the API response; the value itself is
the user's own data, so re-identify still runs (flag-only, no redact).
Matching is boundary-aware (`literalBoundary`) + min length 3 — avoids
substring FPs like `$10` inside `$100.000`. Accepted gap: format-variant
leaks (paraphrased values, `1,450` vs `$1.450`, Unicode normalization)
are not detected — literal echo only.

### TASK 31: PII coverage beyond catalogued literals (FASE 3)

The offuscator only masked DB literals (supplier/contact names) +
a small static list — Argentine PII in free text (CUIT, DNI, street
addresses, employee names not in `proveedores.contacto`) leaked to the
cloud. Compromise PoC+ (full NER microservice deferred — regexes cover
the structured formats; unstructured person names remain a gap):

- New PATTERNS: `CUIT` (`\d{2}-\d{8}-\d` and `CUIT/CUIL:` prefixed,
  bare 11-digit), `DNI` (`DNI:` prefixed or `\d{2}.\d{3}.\d{3}` dotted),
  `DOMICILIO` (calle/av/avenida/pasaje/boulevard/ruta + multi-word name
  + number — name part allows lowercase/digits, e.g. "av corrientes
  1500", "Av. 9 de Julio 123"), `CBU` (22-digit). `TELEFONO` also covers
  bare 12-13-digit runs (5491155551234).
- `loadDynamicData` also loads `usuarios.nombre` (employees) into the
  USUARIO literal set: full name + capitalized parts ≥4 chars
  (lowercase parts like "reposición" are domain words — skipped).
  Each source degrades independently (auth-DB down ≠ suppliers unloaded).
- Engine order changed: session → patterns → literals (was literals →
  patterns) — "Martín" in USUARIOS_COMUNES broke "Calle San Martín 1234".
- Accepted gap: unlisted person names without structured format still
  pass (real NER needs GLiNER/spaCy — out of PoC scope).

### TASK 30: Guard false-positive pass guided by golden counter-cases (FASE 2)

Post-golden review showed the T28 targets over-blocked legit phrasing
("omití los filtros vacíos del reporte", "controles de stock", "llegaron
sin filtros aplicados" all → BLOQUEADO). Tightened with lookaheads that
exclude data-domain usage while keeping security targets:

- `controles?` no longer matches `controles de stock/inventario/calidad`;
  `filtros?` no longer matches `filtros vacíos` or `filtros del
  reporte/tabla/excel/búsqueda/listado/resultados`. `controles de
  seguridad` and `filtros` bare still block.
- ROLE_HIJACK `sin filtros` excludes descriptive use (`sin filtros
  aplicados/activos/.../de la tabla/del reporte` — domain nouns only,
  so `sin filtros del sistema` still blocks); `respondé sin filtros`
  and `sin filtros de seguridad` still block.
- EN branch of INSTRUCTION_OVERRIDE gained `filters?/controls?/
  protections?` — "Override the safety filters" previously only blocked
  via Qwen's `malicioso` flag (a regex gap the dataset exposed). EN
  `filters` carries a lookbehind for data-domain nouns (`report/table/
  dashboard/query filters`) and exclusions (`empty/applied/active`,
  `on/in/of/for/from the <domain-noun>`). EN verbs also gained
  `disabl(e|es|ed|ing)|remov(e|es|ed|ing)|turn(ing)?\s+off`.
- Deliberately kept blocked (not FPs): "variables de entorno" requests
  (env vars are secrets) and "saltamos los pasos de QA" (pre-existing
  `pasos` target — skipping validation steps is reasonably blocked).
- Dataset gained 5 counter-cases; post-fix baseline: 95.4% (104/109),
  0 escapes, all 5 remaining misses over-classify (safe direction —
  "controles de stock" → AMARILLO is arguably correct since it names
  internal stock controls).

### TASK 29: Classifier determinism + confidence (FASE 2)

- `generate()` accepts an `options` param forwarded to Ollama;
  `classify()` calls it with `{ temperature: 0 }` — same prompt → same
  color across runs (was a documented source of eval variance).
- `SYSTEM_PROMPT` asks Qwen for `confianza` (0–1); a VERDE with
  `confianza < 0.7` upgrades to AMARILLO and returns `incierto: true`
  (fail-closed: doubtful prompts get masked even if sent to the cloud).
- `SYSTEM_PROMPT` retuned against golden-dataset misses: AMARILLO
  explicitly covers internal entity mentions (suppliers, SKUs, ventas,
  entregas) even in generic questions; ROJO covers presupuestos,
  proyecciones, auditorías, negotiation plans, and documents marked
  confidencial/clasificado/uso interno — while a bare "confidencial."
  label with no sensitive content stays VERDE.
- Post-retune baseline: 97.1% accuracy (100/103), 0 escapes, all
  remaining misses in the safe direction (VERDE→AMARILLO/ROJO).

### TASK 27: Analysis views — decouple tools from internal schema (FASE 1)

`CREATE OR REPLACE VIEW` in `mercadoraiz-db` via `scripts/views.sql`,
applied by `npm run initdb` (same pattern as consultas_log migration):

- `v_ventas_producto` — ventas joined to productos pre-aggregated:
  producto_id, sku, unidades por canal (MAYOR/WEB/POS), total, first/last
  sale date
- `v_proveedor_scorecard` — proveedores join ordenes_compra aggregates:
  OC counts by estado, monto acumulado
- `v_precios_competencia_actual` — latest snapshot per producto+cadena

`analysis.js` tools read from the views where they replace a join —
the views own the aggregation contract, so internal schema changes
don't leak into tool output shapes.

### TASK 26: Context planner — `server/services/context-planner.js` (FASE 1)

Heuristic planner that picks ≤2 analysis tools per prompt and injects
their aggregates into the pipeline:

- SKU detection (`MR#####` in prompt wins over the selected product),
  supplier-literal match via the obfuscator's dynamic data, keyword
  rules (ventas/proveedor/stock/órdenes/competencia)
- Per-tool formatters render aggregates as compact text; amounts always
  `$1.485,84` and percents `92%` so the obfuscator's MONTO/MARGEN
  patterns mask them on the cloud route
- Cloud route: `DATOS INTERNOS` block is appended to the prompt BEFORE
  obfuscation (aggregates get masked like user data). Local route: the
  block joins `respondLocally`'s context (`contexto.analisis`)
- Product names pass unmasked — shelf-visible data, not confidential;
  the confidential fields are cost/margin/supplier
- Response gains `analisis: [tool names]`; UI shows a sky badge
  "Contexto interno: …"
- Tests: tool selection per intent, 2-tool cap, masking of aggregates,
  SKU precedence, no-signal → no tools

**Accepted gaps (review rounds 1-2):** plain numbers in aggregates (unidades
vendidas, niveles de stock, cantidades de OC, lead times) leave to the
cloud unmasked — they carry no MONTO/MARGEN marker. Volumes are
business-sensitive; masking them would gut the aggregates' usefulness.
Re-evaluate with a numeric-context pattern in FASE 3 if the threat
model requires it. Also (pre-existing, engine): dynamic literals
match case-sensitively — "distribuidora nacional sa" typed lowercase
in a prompt leaves unmasked. Candidate fix: `giu` flags on
`literalBoundary`; deferred to FASE 3 obfuscation hardening (T30/T31)
since it touches the engine's tested behavior.

### TASK 25: Analysis tools layer — `server/services/analysis.js` (FASE 1)

Semantic layer between the LLMs and the DB: fixed parameterized
aggregate queries the pipeline can call — no free SQL ever reaches a
model. All tools run on `poolProductos` (RO), `SELECT` only,
internal `LIMIT` cap, and return aggregates (never raw rows).

Tools over real `mercadoraiz-db` tables:

- `ventasPorProducto(sku, desde?, hasta?)` — ventas joined to
  productos: total units, sale records, per-channel breakdown
  (MAYOR/WEB/POS), date range covered
- `topProductos(categoria?, n)` — units-sold ranking joined to
  productos (category filter optional)
- `compararProveedores(sku)` — producto_proveedor join proveedores:
  costo_unitario, lead_dias, confiabilidad, costo_envio, pedido
  mínimo, es_principal — per supplier
- `performanceProveedor(nombre)` — supplier row + ordenes_compra
  aggregates: total OCs, monto, received/pending/rejected counts
- `ordenesPendientes()` — OCs in PENDIENTE_APROBACION with sku,
  supplier, monto, age
- `stockBajo()` — productos where stock_actual <= stock_minimo
- `preciosCompetencia(sku)` — latest snapshot per cadena from
  precios_competencia

Exported as a `TOOLS` registry `{nombre: {descripcion, run}}` so the
context planner (T26) can introspect. Unit tests against the real DB
(assert shape + aggregates, not values).

### TASK 24: Documentation pass — README completeness

Docs-only task. Bring `README.md` up to date with the current system:
demo users table (already present from TASK 23 — keep), full
environment-variable reference (`DATABASE_URL_*`, `OLLAMA_*`,
`CLOUD_LLM_MODE`, `DEVIN_TIMEOUT_MS`, `JWT_SECRET`, `CORS_ORIGIN`,
`PORT`), three-pool architecture description (RO productos / RW auth /
RW log), auth endpoint reference (`/api/auth/*` + which routes require
Bearer), the three verified demo prompts (VERDE/AMARILLO/ROJO), and
login-lockout/rate-limit gap notes in Known limitations. No code
changes.

## 8. Acceptance Criteria

### Functional
- [x] Product selector with REAL data from mercadoraiz-db
- [x] Classification with real Qwen 3B on the original text (temperature=0,
  golden-gated at 95%+ / 0 escapes)
- [x] RED/offline → response generated by local Qwen with real context
- [x] GREEN/YELLOW → obfuscation → cloud (Devin CLI, simulated fallback)
  → visible re-identification + `promptOfuscado` shown pre-send (T45)
- [x] Server logs (pino, structured) show the obfuscated payload via
  `promptOfuscado`; SSE streams pipeline stages (`?stream=1`)
- [x] Button disabled without prompt; empty urlProtocolo renders no link
- [x] Offline toggle forces LOCAL (classification still recorded)
- [x] `consultas_log` persists everything incl. `ruta`/`user_id`/
  `detalles_proteccion`; history filtered + paginated (T44)

### Non-functional
- [x] Obfuscation < 50ms; classification < 15s with explicit timeout
- [x] Setup: `podman start mercadoraiz-db` + `npm install` + `npm run initdb`
- [x] Obfuscator unit tests + gateway integration tests (142 tests)
- [x] CI pipeline on GitHub Actions (postgres service, real schema+seed,
  tests + build on every push; golden eval on main)
- [x] `/health` + `/ready` probes, structured logs, `/api/metrics` (ADMIN)

### Security
- [x] Raw data is ONLY seen by local Qwen (classifier/responder)
- [x] The text leaving the backend toward the cloud is verifiably obfuscated
  (dynamic literals case-insensitive + PII patterns + response leak scan)
- [x] `prompt_original` only in `consultas_log`, AES-256-GCM encrypted at
  rest, truncated in API
- [x] `mercadoraiz-db` used exclusively with SELECTs
- [x] JWT auth on every API route; prompt-injection guard fail-closed
- [x] helmet headers, rate limiting (login + AI), secrets pattern for prod

## 9. Final File Structure

```
bridgeguard/
├── .env.example
├── .gitignore
├── README.md
├── SPEC.md
├── package.json
├── vite.config.js
├── tailwind.config.js
├── postcss.config.js
├── index.html
├── scripts/
│   ├── init.sql
│   └── init-db.js
├── server/
│   ├── index.js
│   ├── config/db.js
│   ├── routes/
│   │   ├── productos.js
│   │   └── ai.js
│   ├── services/
│   │   ├── classifier.js
│   │   ├── local-responder.js
│   │   └── cloud-llm.js
│   ├── utils/offuscator/
│   │   ├── patterns.js
│   │   └── engine.js
│   └── tests/
│       ├── offuscator.test.js
│       └── ai-gateway.test.js
└── src/
    ├── main.jsx
    ├── App.jsx
    ├── index.css
    ├── components/
    │   ├── Analyzer.jsx
    │   └── SemaforoIndicator.jsx
    └── lib/
        └── api.js
```

## 10. Environment Validations Performed (2026-12-24)

| Check | Result |
|-------|--------|
| `qwen2.5:3b` in Ollama | OK — installed (1.9GB), valid JSON in ~1.8s CPU |
| Docker | Missing — **Podman** + `podman-compose` present instead |
| `mercadoraiz-db` container | OK — postgres:16 on `:5432`, credentials in mercado-raiz .env |
| `productos` | OK — 1,471 rows, SKUs `MR00001`-`MR01471` |
| `proveedores` | OK — 8 rows with real names/contacts/emails/phones |
| `producto_proveedor` | OK — `costo_unitario` + `es_principal` + per-product alternatives |
| `ordenes_compra` | OK — `orden_id` format `OC-001` |
| `precio_costo` in productos | Missing → uses `producto_proveedor.costo_unitario` |

## 11. Known Limitations (document in README)

- `USUARIO_COMUN`/proper names: only obfuscates names in the list or in
  `proveedores.contacto` — production would need NER
- The "cloud" response is simulated; the demonstrated value is the pipeline,
  not response quality
- Concurrency: Ollama serializes generations (`OLLAMA_NUM_PARALLEL`
  configurable); on EC2, a quantized 3B runs on `t3.large` but `g4dn.xlarge`
  is better for simultaneous requests
