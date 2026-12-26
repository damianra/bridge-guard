# Ollama en EC2 dedicada (T61)

BridgeGuard separa el modelo local del resto del stack: la app corre
containerizada en un host y se conecta a Ollama vía `OLLAMA_URL`.
Esta EC2 corre **solo Ollama** (qwen2.5:3b por defecto).

## Sizing de la instancia

| Opción | Specs | Cuándo |
|---|---|---|
| **Recomendado** `g4dn.xlarge` | 4 vCPU, 16 GB RAM, GPU T4 16 GB | Concurrencia real: `OLLAMA_NUM_PARALLEL>1`, respuestas rápidas |
| **Mínimo** `t3.large` | 2 vCPU, 8 GB RAM, sin GPU | Demo/1 usuario a la vez — Ollama serializa generaciones, ~10-20 tok/s en CPU para un 3B cuantizado |
| Host de la app | `t3.small` (2 vCPU, 2 GB) | Alcanza y sobra — la app no carga el modelo |

El modelo qwen2.5:3b ocupa ~2 GB en disco (cuantizado); con GPU entra
entero en VRAM. Si el modelo escala a 7B+, subir a `g4dn.2xlarge` o
`g5.xlarge`.

## Contenedor Ollama (características requeridas)

Imagen oficial `ollama/ollama`. Configuración que debe llevar:

```bash
docker run -d --name ollama \
  --gpus all \                       # solo si la instancia tiene GPU + toolkit
  -p 11434:11434 \
  -v ollama_data:/root/.ollama \    # modelos persistidos
  -e OLLAMA_HOST=0.0.0.0 \
  -e OLLAMA_NUM_PARALLEL=2 \        # concurrent generations (GPU)
  -e OLLAMA_KEEP_ALIVE=24h \        # modelo siempre caliente
  -e OLLAMA_MAX_LOADED_MODELS=1 \
  ollama/ollama
```

En CPU-only (`t3.large`): omitir `--gpus all` y dejar
`OLLAMA_NUM_PARALLEL=1` — paralelizar en CPU empeora la latencia.

Post-deploy:

```bash
docker exec ollama ollama pull qwen2.5:3b
curl http://<ec2>:11434/api/tags   # verificar que el modelo está
```

### Requisitos GPU (si aplica)

1. AMI con drivers NVIDIA (Deep Learning AMI o instalar driver).
2. **NVIDIA Container Toolkit**: `sudo apt install nvidia-container-toolkit`
   (en AMIs sin el repo NVIDIA hay que agregarlo primero — ver docs del
   toolkit) + `sudo nvidia-ctk runtime configure --runtime=docker`
   + restart docker.
3. Verificar GPU passthrough: `docker run --rm --gpus all ollama/ollama
   --version` arranca, pero la prueba real es `nvidia-smi` en el host y
   un `ollama run` cargando el modelo en VRAM.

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

1. EC2 Ollama: docker + toolkit (GPU) + contenedor arriba + `ollama pull`.
2. Host app: `docker compose up -d` (db init automática; `SEED_DEMO=false` si no se quiere seed).
3. `.env` de la app: `OLLAMA_URL` a la IP privada de la EC2, `TRUST_PROXY=1` si hay nginx.
4. Verificar `GET /ready` (sondea Ollama + los 3 pools de DB) y
   `GET /api/metrics`.
