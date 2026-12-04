#!/usr/bin/env bash
# AeroCopilot One-Command Launcher (PostgreSQL Check + FastAPI + Next.js)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
VENV_UVICORN="$BACKEND_DIR/.venv/bin/uvicorn"
VENV_PYTHON="$BACKEND_DIR/.venv/bin/python"

# Ensure Homebrew PostgreSQL tools are discoverable on Apple Silicon & Intel Macs
export PATH="/opt/homebrew/opt/postgresql@16/bin:/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
  local exit_code=$?
  trap - INT TERM EXIT
  echo ""
  echo "[AeroCopilot] Stopping backend and frontend services cleanly..."
  for pid in "$FRONTEND_PID" "$BACKEND_PID"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      pkill -TERM -P "$pid" 2>/dev/null || true
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
  echo "[AeroCopilot] Shutdown complete."
  exit "$exit_code"
}

trap cleanup INT TERM EXIT

# 1. Verify Virtual Environment & Frontend Dependencies
if [[ ! -x "$VENV_UVICORN" || ! -x "$VENV_PYTHON" ]]; then
  echo "[ERROR] Backend virtual environment not found at $BACKEND_DIR/.venv"
  echo "Run: cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
  exit 1
fi

if [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
  echo "[ERROR] Frontend dependencies not installed at $FRONTEND_DIR/node_modules"
  echo "Run: cd frontend && npm install"
  exit 1
fi

# 2. Verify PostgreSQL is Running
PG_HOST="${PGHOST:-localhost}"
PG_PORT="${PGPORT:-5432}"
if [[ -f "$BACKEND_DIR/.env" ]]; then
  env_host=$(grep -E '^PGHOST=' "$BACKEND_DIR/.env" | tail -n1 | cut -d'=' -f2- | tr -d '[:space:]"' || true)
  env_port=$(grep -E '^PGPORT=' "$BACKEND_DIR/.env" | tail -n1 | cut -d'=' -f2- | tr -d '[:space:]"' || true)
  [[ -n "$env_host" ]] && PG_HOST="$env_host"
  [[ -n "$env_port" ]] && PG_PORT="$env_port"
fi

echo "[AeroCopilot] Checking PostgreSQL on ${PG_HOST}:${PG_PORT}..."
if command -v pg_isready >/dev/null 2>&1; then
  if ! pg_isready -h "$PG_HOST" -p "$PG_PORT" >/dev/null 2>&1; then
    echo "[ERROR] PostgreSQL is not accepting connections on ${PG_HOST}:${PG_PORT}."
    echo "Start PostgreSQL first, e.g.: brew services start postgresql@16"
    exit 1
  fi
else
  if ! "$VENV_PYTHON" -c "import sys; sys.path.insert(0, '$BACKEND_DIR'); import database; database.get_connection(register_pgvector=False).close()" >/dev/null 2>&1; then
    echo "[ERROR] Unable to connect to PostgreSQL database."
    echo "Ensure PostgreSQL is running and backend/.env matches your database settings."
    exit 1
  fi
fi
echo "[AeroCopilot] PostgreSQL OK."

# 3. Start FastAPI Backend & Next.js Frontend
echo "[AeroCopilot] Starting FastAPI backend on http://localhost:8000 ..."
(cd "$BACKEND_DIR" && exec "$VENV_UVICORN" main:app --host 0.0.0.0 --port 8000 --reload) &
BACKEND_PID=$!

echo "[AeroCopilot] Starting Next.js frontend on http://localhost:3000 ..."
(cd "$FRONTEND_DIR" && exec npm run dev) &
FRONTEND_PID=$!

echo "[AeroCopilot] Workbench running. Press Ctrl+C to stop both servers."
wait "$BACKEND_PID" "$FRONTEND_PID"
