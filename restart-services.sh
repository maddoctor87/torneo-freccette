#!/usr/bin/env bash
# Restart stack for torneo-freccette via Docker.
# Usage: ./restart-services.sh

set -euo pipefail

NGINX_DIR="/home/madpi/serverngirx"

echo "==> Restarting torneo-freccette Docker stack"

if [[ ! -d "$NGINX_DIR" || ! -f "$NGINX_DIR/docker-compose.yml" ]]; then
  echo "Errore: directory o docker-compose.yml non trovati in $NGINX_DIR"
  exit 1
fi

cd "$NGINX_DIR"

echo "Stopping existing containers..."
docker compose down

echo "Starting containers in detached mode..."
docker compose up -d

echo "Stack restarted."
