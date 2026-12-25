# BridgeGuard — self-contained fullstack image (podman/docker)
# Build:  podman build --format docker -t bridgeguard .
#         (--format docker keeps the HEALTHCHECK; OCI format drops it)
# Run:    podman run --rm -d --network=host -e ... bridgeguard
#         (Postgres + Ollama live on the host — see README §Container)

# ── Stage 1: frontend build ────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ── Stage 2: runtime ───────────────────────────────────────────────
FROM node:24-alpine
ENV NODE_ENV=production \
    DOTENV_CONFIG_QUIET=true
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY scripts ./scripts
COPY --from=build /app/dist ./dist

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
