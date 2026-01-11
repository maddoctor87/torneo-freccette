#!/usr/bin/env bash
# Restart Node services for torneo-freccette (server.js + server/video-signaling.js).
# Usage: ./restart-services.sh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="/tmp"
JWT_FILE="$ROOT_DIR/.jwt_secret"
PID_DIR="$ROOT_DIR/.pids"

PIDS=()

mkdir -p "$PID_DIR"

stop_process() {
  local pattern="$1"
  local pids
  pids=$(pgrep -f "$pattern" || true)
  if [[ -n "$pids" ]]; then
    echo "Stopping processes matching '$pattern': $pids"
    kill $pids 2>/dev/null || true
    # Wait briefly for clean exit
    sleep 1
    # Force kill if still running
    local still
    still=$(pgrep -f "$pattern" || true)
    if [[ -n "$still" ]]; then
      echo "Forcing stop for: $still"
      kill -9 $still 2>/dev/null || true
    fi
  else
    echo "No running processes matching '$pattern' found."
  fi
}

stop_pidfile() {
  local name="$1"
  local expected_substr="$2"
  local pid_file="$PID_DIR/$name.pid"
  if [[ ! -f "$pid_file" ]]; then
    return 0
  fi

  local pid
  pid="$(cat "$pid_file" 2>/dev/null || true)"
  rm -f "$pid_file" || true

  if [[ -z "${pid:-}" ]]; then
    return 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi

  local args
  args="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  if [[ -n "$expected_substr" && "$args" != *"$expected_substr"* ]]; then
    echo "PID $pid da $name.pid non combacia ($args), salto kill"
    return 0
  fi

  echo "Stopping $name (pid $pid): $args"
  kill "$pid" 2>/dev/null || true
  sleep 1
  if kill -0 "$pid" 2>/dev/null; then
    echo "Forcing stop for $name (pid $pid)"
    kill -9 "$pid" 2>/dev/null || true
  fi
}

pids_on_port() {
  local port="$1"
  ss -ltnp 2>/dev/null | awk -v port=":${port}" '
    $4 ~ port"$" {
      if (match($0, /pid=([0-9]+)/, m)) print m[1];
    }
  ' | sort -u
}

stop_port() {
  local port="$1"
  local pids
  pids="$(pids_on_port "$port" || true)"
  if [[ -z "$pids" ]]; then
    return 0
  fi
  echo "Stopping processes listening on tcp:$port: $pids"
  kill $pids 2>/dev/null || true
  sleep 1
  local still
  still="$(pids_on_port "$port" || true)"
  if [[ -n "$still" ]]; then
    echo "Forcing stop on tcp:$port: $still"
    kill -9 $still 2>/dev/null || true
  fi
}

start_process() {
  local name="$1"
  local cmd="$2"
  local log_file="$3"
  local pid_file="$PID_DIR/$name.pid"
  echo "Starting $name: $cmd"
  nohup bash -lc "$cmd" >"$log_file" 2>&1 &
  local pid=$!
  printf '%s\n' "$pid" >"$pid_file"
  echo "  -> pid $pid (pidfile $pid_file), logging to $log_file"
}

echo "==> Restarting torneo-freccette services"
cd "$ROOT_DIR"

# Build frontend (if package.json exists)
if [[ -f "$ROOT_DIR/package.json" ]]; then
  echo "Building frontend..."
  npm run build
fi

# Ensure a stable JWT secret across restarts
if [[ -z "${JWT_SECRET:-}" ]]; then
  if [[ -f "$JWT_FILE" ]]; then
    JWT_SECRET="$(<"$JWT_FILE")"
    export JWT_SECRET
  else
    if command -v openssl >/dev/null 2>&1; then
      JWT_SECRET="$(openssl rand -hex 32)"
    else
      JWT_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
    fi
    printf '%s\n' "$JWT_SECRET" > "$JWT_FILE"
    chmod 600 "$JWT_FILE"
    export JWT_SECRET
    echo "Generated JWT_SECRET and saved to $JWT_FILE"
  fi
fi

# Stop existing processes (safer matching to avoid killing other nodes)
# 1) pidfile (se presenti)
stop_pidfile "server" "node server.js"
stop_pidfile "signaling" "node server/video-signaling.js"
# 2) kill per porta (fallback robusto)
stop_port 3000
stop_port 4000
# 3) pattern (ultimo fallback)
stop_process "node server\\.js"
stop_process "node server/video-signaling\\.js"

# Start services
start_process "server" "cd \"$ROOT_DIR\" && export JWT_SECRET=\"$JWT_SECRET\" && exec node server.js" "$LOG_DIR/freccette-server.log"
start_process "signaling" "cd \"$ROOT_DIR\" && export JWT_SECRET=\"$JWT_SECRET\" && exec node server/video-signaling.js" "$LOG_DIR/freccette-signaling.log"

# Restart nginx container (reverse proxy)
NGINX_DIR="/home/mad/serverngirx"
if [[ -d "$NGINX_DIR" && -f "$NGINX_DIR/docker-compose.yml" ]]; then
  echo "Restarting nginx reverse proxy..."
  (cd "$NGINX_DIR" && docker compose restart mad-dev-nginx)
fi

echo "Done."
