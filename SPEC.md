# SPEC: BridgeGuard — PoC de Modelo Híbrido con Semáforo de Datos
(v2 — revisada con validaciones de entorno del 2026-12-24)

## 1. Resumen Ejecutivo

Construir una micro-aplicación llamada **BridgeGuard** que demuestra una arquitectura
de IA híbrida con "semáforo de datos". El sistema actúa como un puente seguro entre
el usuario y los LLMs externos: **clasifica cada prompt con un LLM local sobre el
texto original** (el único componente con acceso a datos sensibles), decide si enviar
a la nube o resolver localmente, **ofusca antes de que nada salga**, y re-identifica
la respuesta antes de mostrarla.

**Caso de uso**: Un comprador copia y pega un correo de un proveedor (con precios,
márgenes, códigos internos) en el asistente. El sistema detecta y protege
automáticamente esos datos, y devuelve una recomendación segura.

**Cambio clave vs. spec v1**: el orden del pipeline se invirtió. Primero clasifica
el LLM local (que puede ver datos crudos sin riesgo, porque no sale de la empresa),
y solo si el veredicto es VERDE/AMARILLO se ofusca y se envía a la nube. Esto da
mejor señal de clasificación (el clasificador ve el contexto real, no placeholders)
y es más coherente: un ROJO semántico (estrategia, negociación interna) se detecta
aunque no haya datos ofuscables.

## 2. Decisiones de Diseño (Confirmadas)

| Decisión | Valor |
|----------|-------|
| LLM Local | **Ollama real con `qwen2.5:3b`** — VERIFICADO: instalado (1.9GB), responde JSON en ~1.8s en CPU |
| LLM Nube | **Simulado** con respuestas hardcodeadas por caso (evitar costo y API keys en PoC) |
| Pipeline | **Clasificar (original) → enrutar → ofuscar solo si va a nube → re-identificar** |
| Resolución local | **Segundo uso de Qwen 3B**: para ROJO u offline, Qwen *genera* la respuesta local con datos reales (no texto hardcodeado) |
| Autenticación | **Sesión abierta**, sin login. El usuario se identifica por contexto (producto seleccionado) |
| Historial | **Sí**, `consultas_log` en database separada `bridgeguard` del mismo container |
| Modo Offline | **Toggle manual** en la UI; fuerza ruta local aunque la clasificación siga corriendo |
| Base de datos | **Reusa container `mercadoraiz-db`** (postgres:16, podman) — VERIFICADO: 1.471 productos reales |
| Nombre del proyecto | **BridgeGuard** |

## 3. Stack Técnico (validado en el entorno)

- **Frontend**: React + Vite + Tailwind CSS + `lucide-react` (íconos)
- **Backend**: Node.js 24 + Express
- **Base de Datos**: PostgreSQL 16 — container podman `mercadoraiz-db` existente en `:5432`
  - Pool RO → database `mercadoraiz-db` (productos, proveedores, producto_proveedor)
  - Pool RW → database `bridgeguard` (solo `consultas_log`)
- **LLM Local**: Ollama corriendo `qwen2.5:3b` en `http://localhost:11434`
- **Tests**: Vitest
- **Contenedores**: **Podman** (no hay Docker en el sistema; `podman-compose` y
  `docker-compose` existen pero NO se necesitan — se reusa el container de mercado-raiz)

## 4. Arquitectura

```
┌──────────────────────────────────────────────────────┐
│  FRONTEND (React + Vite + Tailwind)                  │
│  - Selector de producto                              │
│  - Textarea de prompt                                │
│  - Botón deshabilitado hasta que haya cambios        │
│  - Toggle "Simular modo offline"                     │
│  - Panel resultado con semáforo + contador           │
│  - Historial lateral de consultas                    │
└─────────────────────┬────────────────────────────────┘
                      │ POST /api/ai/analizar
                      ▼
┌──────────────────────────────────────────────────────┐
│  BACKEND (Express Gateway)                           │
│  1. Clasificador (Qwen 3B — ve el texto ORIGINAL)    │
│  2. Enrutador (semáforo + toggle offline)            │
│  3. Ofuscador (regex + mapa) — solo si va a la nube  │
│  4. Re-identificador                                 │
│  5. Logger (persiste en consultas_log)               │
└─────────────────────┬────────────────────────────────┘
                      │
        ┌─────────────┼──────────────┬─────────────┐
        ▼             ▼              ▼             ▼
   ┌─────────┐   ┌──────────┐   ┌─────────┐  ┌──────────┐
   │ Ollama  │   │ Ollama   │   │ LLM     │  │ Postgres │
   │ Qwen 3B │   │ Qwen 3B  │   │ Nube    │  │ podman   │
   │ clasif. │   │ respuesta│   │ (simul.)│  │ :5432    │
   │         │   │ local    │   │         │  │ RO + RW  │
   └─────────┘   └──────────┘   └─────────┘  └──────────┘
    siempre corre   solo ROJO/    solo VERDE/
                    offline       AMARILLO
```

## 5. Modelo de Datos (ajustado al schema real de mercadoraiz-db)

### Tablas existentes (solo lectura) — database `mercadoraiz-db`

**`productos`** (1.471 filas reales — VERIFICADO):
- `sku` text — formato `MR00001`..`MR01471` (matchea `\bMR\d{5}\b`)
- `nombre` text, `precio_venta` double, `proveedor_id` int FK
- ⚠️ NO existe `precio_costo` — el costo está en `producto_proveedor`

**`producto_proveedor`**:
- `producto_id`, `proveedor_id`, `costo_unitario` double, `es_principal` int
- Un producto puede tener varios proveedores → habilita el caso de uso
  "¿qué proveedor alternativo tengo?" con datos reales

**`proveedores`** (8 filas reales — VERIFICADO):
- `nombre` (Mayorista Central SA, Bebidas del Litoral SA, Frescos del Sur SA, ...)
- `contacto` (María González, Roberto Díaz, ...), `email`, `telefono`
- Se cargan al inicio del ofuscador como literales dinámicos

**`ordenes_compra`**: `orden_id` formato `OC-001` (matchea `\bOC-\d+\b`)

### Tabla nueva — database `bridgeguard`
```sql
CREATE TABLE IF NOT EXISTS consultas_log (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMP DEFAULT NOW(),
  prompt_original TEXT NOT NULL,      -- auditoría interna solamente
  prompt_ofuscado TEXT,               -- NULL si fue ROJO/offline (nunca se ofuscó)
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
Notas:
- `prompt_ofuscado` pasa a nullable: en ruta local no existe ofuscación.
- Se agrega `ruta` para auditar a dónde fue cada consulta.
- `classification` siempre tiene valor: el clasificador corre siempre
  (es local, no cuesta nada ni filtra datos) aunque offlineMode fuerce ruta LOCAL.

## 6. Flujo de Datos (Ejemplo Real — pipeline actualizado)

**Entrada del usuario**:
> "Acabo de recibir este mensaje de Frescos del Sur SA: 'Hola Damian, el nuevo
> precio será $1.450 por unidad, margen neto del 14.5%'. ¿Rompe nuestro mínimo
> del 18%? ¿Qué proveedor alternativo tengo para MR00001?"

**Paso 1 — Clasificación (Qwen 3B sobre el texto ORIGINAL)**:
```json
{ "color": "AMARILLO", "motivo": "Negociación de precios con proveedor; datos puntuales ofuscables" }
```
El clasificador es el ÚNICO que ve datos crudos — corre en local, no filtra nada.

**Paso 2 — Enrutamiento**:
- `offlineMode === true` → ruta LOCAL (Qwen genera la respuesta)
- `color === 'ROJO'` → ruta LOCAL
- `VERDE`/`AMARILLO` → ruta NUBE (previa ofuscación)

**Paso 3a — Si va a la nube: Ofuscación**:
```
"Acabo de recibir este mensaje de [PROVEEDOR_A1B2C3]:
'Hola [USUARIO_G7H8I9], el nuevo precio será [MONTO_J0K1L2] por unidad,
margen neto del [MARGEN_M3N4O5]'. ¿Rompe nuestro mínimo del [MARGEN_N6O7P8]?
¿Qué proveedor alternativo tengo para [SKU_Q9R0S1]?"
```

**Paso 3b — Si es ROJO/offline**: Qwen genera la respuesta con contexto real
(producto seleccionado + proveedores alternativos de `producto_proveedor`).

**Paso 4 — Re-identificación** (solo ruta nube): reemplaza placeholders con el mapa.

**Paso 5 — Persistencia** en `consultas_log`.

**Paso 6 — Respuesta al frontend**:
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

## 7. Tareas Desglosadas (Orden de Ejecución)

### TAREA 1: Setup del proyecto y estructura base
- `package.json` (type: module) con `express`, `pg`, `cors`, `dotenv`,
  `react`, `react-dom`, `lucide-react`; devDeps: `vite`, `@vitejs/plugin-react`,
  `tailwindcss@^3`, `postcss`, `autoprefixer`, `vitest`
- Scripts: `dev` (vite), `api` / `dev:api` (node server/index.js), `build`,
  `initdb` (node scripts/init-db.js), `test` (vitest run)
- Proxy de Vite `/api` → `http://localhost:4000`
- `.env.example`:
  ```
  DATABASE_URL_PRODUCTOS=postgres://mercadoraiz:dev-local-2026@localhost:5432/mercadoraiz-db
  DATABASE_URL_LOG=postgres://mercadoraiz:dev-local-2026@localhost:5432/bridgeguard
  OLLAMA_URL=http://localhost:11434
  OLLAMA_MODEL=qwen2.5:3b
  OLLAMA_TIMEOUT_MS=15000
  PORT=4000
  ```

### TAREA 2: Inicialización de la DB de log (SIN docker-compose)
- `scripts/init.sql`: CREATE TABLE `consultas_log` + índice por fecha
- `scripts/init-db.js` (npm run initdb):
  1. Conecta a `mercadoraiz-db`, crea database `bridgeguard` si no existe
  2. Conecta a `bridgeguard`, ejecuta `init.sql`
- Pre-requisito documentado: `podman start mercadoraiz-db`
- ~~seed-productos.sql~~ ELIMINADO — hay 1.471 productos reales

### TAREA 3: Motor de Ofuscación — `server/utils/offuscator/patterns.js`
- `EMAIL`: `\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b`
- `TELEFONO`: `\+\d{1,3}[\d\s().-]{7,}\d` (cubre "+54 11 5555-0105" del seed real)
- `COD_PROV`: `\bPROV-\d{4,}\b` (por si el usuario tipea códigos)
- `ORDEN_COMPRA`: `\bOC-\d{3,}\b` (cubre OC-001 reales)
- `SKU_MR`: `\bMR\d{5}\b` (cubre los 1.471 SKUs reales)
- `MONTO`: `\$\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\bUSD\s?\d[\d.,]*`
- `MARGEN`: `\b\d{1,3}(?:[.,]\d{1,2})?\s?%`
- `USUARIOS_COMUNES`: lista base (Damian, María, ...) — se fusiona con
  `proveedores.contacto` cargado desde la DB

### TAREA 4: Motor de Ofuscación — `server/utils/offuscator/engine.js`
Clase `OffuscatorEngine`:
- `setDynamicData({ proveedores, usuarios })` — nombres reales de la DB,
  procesados como literales escapados, de más largo a más corto
- `offuscate(text, sessionData)` → `{ offuscatedText, map, stats }`
  - sessionData primero (contexto del producto seleccionado), luego literales
    dinámicos, luego regex
  - `Map` placeholder→valor + `Map` "TIPO|valor"→placeholder (mismo valor,
    mismo placeholder, sin duplicar)
- `reidentify(text, map)` — placeholders no mapeados quedan como están (no rompe)
- `placeholdersIn(text)` — helper para el simulador de nube
- `_hash(value)` → SHA256, 6 chars uppercase

### TAREA 5: Tests unitarios del ofuscador — `server/tests/offuscator.test.js`
- Ofusca emails, teléfonos, SKUs, proveedores, montos, márgenes, OCs
- Mismo valor repetido → mismo placeholder (map.size === 1)
- sessionData se ofusca antes que patrones
- Re-identificación round-trip
- Stats total + byType correctos
- Texto vacío/null no rompe

### TAREA 6: Servicio Clasificador — `server/services/classifier.js`
- `classify(originalText)` → Ollama `POST ${OLLAMA_URL}/api/generate`, `stream:false`
- Recibe el texto ORIGINAL (es local — el único con acceso a datos)
- Prompt de sistema: "Sos un clasificador de seguridad de datos. Clasificá en
  VERDE (consulta genérica, sin datos de negocio), AMARILLO (contiene datos o
  lógica de negocio que pueden ofuscarse para envío seguro a la nube), ROJO
  (información estratégica/confidencial que NO debe salir de la empresa aunque
  se ofusque: estrategia, márgenes globales, listas de clientes, credenciales).
  Respondé SOLO con JSON: {\"color\": \"...\", \"motivo\": \"...\"}"
- `AbortController` con `OLLAMA_TIMEOUT_MS` (default 15s)
- Parseo robusto del JSON (extraer primer `{...}` del response)
- Fallback AMARILLO si Ollama no responde o el JSON es inválido

### TAREA 7: Servicio Respuesta Local — `server/services/local-responder.js`
- `respondLocally(originalText, contexto)` → segundo uso de Qwen 3B
- `contexto`: producto seleccionado (sku, nombre, costo principal) + proveedores
  alternativos desde `producto_proveedor` (costo_unitario, es_principal=0)
- Prompt: "Sos el asistente interno de compras. Respondé en español, breve,
  usando SOLO estos datos internos: {contexto}. Consulta: {texto}"
- Mismo timeout/parseo que classifier; fallback a mensaje predefinido si falla
- Justificación: ROJO/offline no puede salir a la nube, pero Qwen local puede
  ver los datos reales — es el corazón del "modelo híbrido"

### TAREA 8: Servicio LLM Nube (simulado) — `server/services/cloud-llm.js`
- `callCloudLLM(offuscatedText, map, context)` — recibe el MAPA de ofuscación
  para que sus templates interpolen placeholders reales (demuestra la
  re-identificación en la respuesta)
- Respuestas por patrones detectados en el texto ofuscado:
  - contiene `MARGEN` + `MONTO` → análisis de margen citando `[MONTO_X]`/`[MARGEN_Y]`
  - contiene `SKU_MR` → análisis de proveedor alternativo citando `[SKU_...]`
  - default → análisis genérico
- Latencia simulada 800ms
- **Log de demostración**: imprime en consola el texto EXACTO que "saldría" a
  la nube (ofuscado) — evidencia visual de que no hay datos sensibles

### TAREA 9: Endpoint de productos — `server/routes/productos.js`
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
- Error → array vacío + flag de fallback (nunca romper)

### TAREA 10: Endpoint principal — `server/routes/ai.js`
`POST /api/ai/analizar` body: `{ prompt, productoSeleccionado, offlineMode }`

Flujo (orden nuevo):
1. Prompt vacío → respuesta fallback informativa (no error)
2. **Clasificar con Qwen sobre el original** (siempre corre — es local)
3. Determinar ruta: `offlineMode || color === 'ROJO'` → LOCAL, si no → NUBE
4. **LOCAL**: `respondLocally(original, contexto)` — sin ofuscación,
   `prompt_ofuscado = NULL` en el log
5. **NUBE**: `offuscate(original, sessionData)` → `callCloudLLM(ofuscado, map)`
   → `reidentify(respuesta, map)`
6. `tiempo_total_ms`, persistir, responder JSON
- try/catch global → fallback, NUNCA 500 crudo

`GET /api/ai/historial?limit=20` → últimas 20, `prompt_original` truncado a 100 chars

### TAREA 11: Server principal — `server/index.js` + `server/config/db.js`
- `db.js`: dos pools — `poolProductos` (DATABASE_URL_PRODUCTOS) y
  `poolLog` (DATABASE_URL_LOG)
- Al iniciar: cargar nombres de `proveedores` + `contacto` →
  `offuscator.setDynamicData(...)`
- Express + cors + json; rutas `/api/productos`, `/api/ai`; puerto 4000

### TAREA 12-15: Frontend (sin cambios vs. spec v1)
- `src/lib/api.js`: `fetchProductos()`, `analizarPrompt()`, `fetchHistorial()`
- `SemaforoIndicator.jsx`: círculo de color + label (VERDE/AMARILLO/ROJO) +
  indicador de ruta (NUBE/LOCAL)
- `Analyzer.jsx`: mismas preferencias críticas (botón disabled, toggle offline,
  badge totalProtected, urlProtocolo condicional, fallback en errores,
  historial lateral)
- `App.jsx`: header "BridgeGuard" con ícono `ShieldCheck` de lucide-react

### TAREA 16: README.md
- Setup real validado:
  1. `podman start mercadoraiz-db`
  2. `ollama serve` + verificar `ollama list` → `qwen2.5:3b`
  3. `npm install`
  4. `npm run initdb`
  5. `npm run api` + `npm run dev`
- Prompt de prueba (correo del proveedor)
- Explicación del semáforo, el pipeline clasificar→ofuscar, y el toggle offline

### TAREA 17: Tests de integración — `server/tests/ai-gateway.test.js`
- Prompt vacío → fallback
- Prompt sensible → clasifica → ofusca → respuesta sin datos crudos → log persistido
- offlineMode=true → ruta LOCAL, `prompt_ofuscado` NULL
- Historial trunca prompt a 100 chars
- Mock de fetch a Ollama para tests determinísticos

## 8. Criterios de Aceptión

### Funcionales
- [ ] Selector de producto con datos REALES de mercadoraiz-db
- [ ] Clasificación con Qwen 3B real sobre el texto original
- [ ] ROJO/offline → respuesta generada por Qwen local con contexto real
- [ ] VERDE/AMARILLO → ofuscación → nube simulada → re-identificación visible
- [ ] Consola del server muestra el texto ofuscado que "saldría" a la nube
- [ ] Botón disabled sin prompt; urlProtocolo vacío no renderiza enlace
- [ ] Toggle offline fuerza LOCAL (clasificación sigue registrándose)
- [ ] `consultas_log` persiste todo incl. `ruta`; historial muestra últimas 20

### No Funcionales
- [ ] Ofuscación < 50ms; clasificación < 15s con timeout explícito
- [ ] Setup: `podman start mercadoraiz-db` + `npm install` + `npm run initdb`
- [ ] Tests unitarios ofuscador + integración gateway

### Seguridad
- [ ] Datos crudos SOLO los ve Qwen local (clasificador/respondedor)
- [ ] El texto que sale del backend hacia "la nube" está verificablemente ofuscado
- [ ] `prompt_original` solo en `consultas_log` (auditoría interna), truncado en API
- [ ] `mercadoraiz-db` usada exclusivamente con SELECTs

## 9. Estructura de Archivos Final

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

## 10. Validaciones de entorno realizadas (2026-12-24)

| Check | Resultado |
|-------|-----------|
| `qwen2.5:3b` en Ollama | ✅ Instalado (1.9GB), JSON correcto en ~1.8s CPU |
| Docker | ❌ No existe — hay **Podman** + `podman-compose` |
| Container `mercadoraiz-db` | ✅ postgres:16 en `:5432`, credenciales en .env de mercado-raiz |
| `productos` | ✅ 1.471 filas, SKUs `MR00001`-`MR01471` |
| `proveedores` | ✅ 8 filas con nombres/contactos/emails/teléfonos reales |
| `producto_proveedor` | ✅ `costo_unitario` + `es_principal` + alternativas por producto |
| `ordenes_compra` | ✅ `orden_id` formato `OC-001` |
| `precio_costo` en productos | ❌ No existe → se usa `producto_proveedor.costo_unitario` |

## 11. Limitaciones conocidas (documentar en README)

- `USUARIO_COMUN`/nombres propios: solo ofusca los que están en la lista o en
  `proveedores.contacto` — producción necesitaría NER
- La respuesta de la "nube" es simulada; el valor demostrado es el pipeline,
  no la calidad de respuesta
- Concurrencia: Ollama serializa generaciones (`OLLAMA_NUM_PARALLEL`
  configurable); para EC2, un 3B cuantizado corre en `t3.large` pero mejor
  `g4dn.xlarge` para requests simultáneas
