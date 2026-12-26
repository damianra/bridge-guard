# Ollama en EC2 dedicada (T61)

BridgeGuard separa el modelo local del resto del stack: la app corre
containerizada en un host y se conecta a Ollama vía `OLLAMA_URL`.
Esta EC2 corre **solo Ollama** (qwen2.5:3b por defecto).

## Sizing de la instancia

| Opción | Specs | Cuándo |
|---|---|---|
| **Recomendado** `g4dn.xlarge` | 4 vCPU, 16 GB RAM, GPU T4 16 GB | Concurrencia real: `OLLAMA_NUM_PARALLEL>1`, respuestas rápidas |
| **Mínimo** `t3.large` | 2 vCPU, 8 GB RAM, sin GPU | Demo/1 usuario a la vez — Ollama serializa generaciones; medido ~114 tok/s de prompt-processing en CPU (contextos grandes tardan ~13 s solo en evaluarse) |
| Host de la app | `t3.small` (2 vCPU, 2 GB) | Alcanza y sobra — la app no carga el modelo |

El modelo qwen2.5:3b ocupa ~2 GB en disco (cuantizado); con GPU entra
entero en VRAM. Si el modelo escala a 7B+, subir a `g4dn.2xlarge` o
`g5.xlarge`.

## Instalación bare-metal (recomendada)

En una EC2 de propósito único, Docker no aporta nada: un daemon extra
(~100-150 MB RAM), port mapping innecesario y otro runtime que puede
caer. El binario nativo con systemd es más simple y más barato:

```bash
curl -fsSL https://ollama.com/install.sh | sh   # binario + systemd unit
# el instalador ya habilita y arranca el servicio — verificar con:
sudo systemctl status ollama
```

Configuración via override de systemd:

```ini
# /etc/systemd/system/ollama.service.d/override.conf
[Service]
Environment="OLLAMA_HOST=0.0.0.0"
Environment="OLLAMA_KEEP_ALIVE=24h"        # modelo siempre caliente
Environment="OLLAMA_NUM_PARALLEL=2"        # solo con GPU; en CPU dejar 1
Environment="OLLAMA_MAX_LOADED_MODELS=1"
```

```bash
sudo systemctl daemon-reload && sudo systemctl restart ollama
ollama pull qwen2.5:3b                     # ~2 GB, una sola vez
curl http://localhost:11434/api/tags       # verificar
```

Logs con `journalctl -u ollama -f`; updates = re-correr `install.sh`.

### Alternativa Docker

Solo si se quiere consistencia con el host de la app (version pinning
del binario):

```bash
docker run -d --name ollama --network host --gpus all \
  -v ollama_data:/root/.ollama \
  -e OLLAMA_KEEP_ALIVE=24h -e OLLAMA_MAX_LOADED_MODELS=1 \
  ollama/ollama
docker exec ollama ollama pull qwen2.5:3b
```

(`--network host` evita el NAT del port mapping — solo Linux Docker;
`--gpus all` solo con GPU + toolkit — ver abajo.)

### Requisitos GPU (si aplica)

1. AMI con drivers NVIDIA (Deep Learning AMI o instalar driver).
2. **Instalación nativa**: Ollama detecta la GPU solo — no hace falta
   toolkit de contenedores. **Con Docker**: `sudo apt install
   nvidia-container-toolkit` (en AMIs sin el repo NVIDIA hay que
   agregarlo primero) + `sudo nvidia-ctk runtime configure
   --runtime=docker` + restart docker.
3. Verificar: `nvidia-smi` en el host muestra la T4, y `journalctl -u
   ollama` reporta `CUDA` al cargar el modelo.

## Limitaciones entre consultas (leer antes de dimensionar)

1. **Serialización en CPU**: `OLLAMA_NUM_PARALLEL>1` solo rinde con
   GPU. En CPU los slots compiten por los mismos cores — paralelizar
   empeora la latencia de todas las requests. CPU-only = efectivamente
   una generación a la vez; N usuarios concurrentes → fila.
2. **Timeout del lado de la app**: el default `OLLAMA_TIMEOUT_MS=15000`
   no alcanza en CPU con contextos grandes — medido en vivo: ~114 tok/s
   de prompt-processing → ~1.800 tokens de contexto ya consumen ~13 s
   antes de generar el primer token; la request murió con 500 a los 15 s.
   Recomendación: **CPU-only → 60-120 s; GPU → 15-30 s** alcanzan.
3. **`num_ctx` trunca silenciosamente**: contextos que exceden la
   ventana del modelo se recortan sin error — el síntoma son respuestas
   degradadas (pierde el principio del contexto), no un HTTP 4xx.
4. **RAM vs modelo**: el 3B cuantizado son ~2-3 GB residentes con
   `KEEP_ALIVE`; en instancias chicas el riesgo es OOM del host si se
   carga otra cosa, no el modelo en sí.
5. **Sin auth ni TLS nativos**: el puerto 11434 queda expuesto a quien
   lo alcance — cerrarlo por Security Group (ver abajo), nunca público.
6. **Techo del 3B** (no lo arregla el hardware): drift a portugués en
   respuestas largas, recálculo ocasional pese a "citá los valores", sin
   tool-calling confiable. El pipeline ya compensa esto con la capa
   determinística — más GPU solo acelera, no mejora la calidad.

## Red / seguridad (uso interno, sin dominio público)

- **Security Group de la EC2 Ollama**: abrir 11434 **solo** desde el SG
  de la instancia de la app (no 0.0.0.0/0). Ollama no tiene auth.
- **Security Group de la app**: 443/80 desde la red corporativa (o VPN);
  4000 solo localhost si va detrás de nginx.
- La app apunta con `OLLAMA_URL=http://<ip-privada-ec2>:11434` — IPs
  privadas dentro del VPC, no hace falta dominio ni IP elástica si la
  EC2 no se recrea (si puede recrearse, IP elástica o DNS interno).
- Postgres puede correr en el host de la app vía compose (red interna,
  puerto 5432 solo en 127.0.0.1) — para RDS, editar `DATABASE_URL_*`
  en el bloque `environment:` del compose (esa sección pisa a `.env`).

## TLS interno (si se requiere HTTPS)

Sin dominio público, la opción es la CA corporativa o cert interno:

```nginx
# /etc/nginx/sites-available/bridgeguard
server {
  listen 443 ssl;
  server_name bridgeguard.<dominio-interno>;
  ssl_certificate     /etc/ssl/corp/bridgeguard.crt;   # emitido por CA interna
  ssl_certificate_key /etc/ssl/corp/bridgeguard.key;
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header X-Forwarded-For $remote_addr;     # requerido por TRUST_PROXY=1
    proxy_set_header Host $host;
  }
}
```

App `.env` correspondiente: `TRUST_PROXY=1`, `CORS_ORIGIN=https://bridgeguard.<dominio-interno>`.

## Checklist de arranque

1. EC2 Ollama: `install.sh` + systemd override + `ollama pull` (o
   contenedor si se eligió Docker).
2. Host app: `docker compose up -d` (db init automática; `SEED_DEMO=false` si no se quiere seed).
3. `.env` de la app: `OLLAMA_URL` a la IP privada de la EC2,
   `OLLAMA_TIMEOUT_MS` acorde al tier (60-120 s CPU / 15-30 s GPU),
   `TRUST_PROXY=1` si hay nginx.
4. Verificar `GET /ready` (sondea Ollama + los 3 pools de DB) y
   `GET /api/metrics`.
