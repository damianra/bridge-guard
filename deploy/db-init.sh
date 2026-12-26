#!/bin/sh
# docker-entrypoint-initdb.d — runs once on a fresh pgdata volume.
# Creates the two databases BridgeGuard needs:
#   mercadoraiz-db (POSTGRES_DB): catalog + auth (schema, views, demo seed)
#   bridgeguard: consultas_log audit table only
set -e
PSQL="psql -v ON_ERROR_STOP=1 -U $POSTGRES_USER"

$PSQL -d "$POSTGRES_DB" -f /init-scripts/ci-schema.sql
$PSQL -d "$POSTGRES_DB" -f /init-scripts/views.sql

# Demo seed (users + sample catalog). Only on first boot — the volume is
# empty by definition here, so the TRUNCATE in ci-seed.sql is safe.
# Skip with SEED_DEMO=false for a clean production ingest.
if [ "${SEED_DEMO:-true}" = "true" ]; then
  $PSQL -d "$POSTGRES_DB" -f /init-scripts/ci-seed.sql
fi

$PSQL -d "$POSTGRES_DB" -c "CREATE DATABASE bridgeguard"
$PSQL -d bridgeguard -f /init-scripts/init.sql
