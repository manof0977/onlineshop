#!/bin/bash
# Import Intelligence — one-click start for macOS.
# First time: right-click this file -> Open (macOS security prompt), or run:
#   chmod +x START_MAC.command
cd "$(dirname "$0")"
echo "============================================================"
echo "  Import Intelligence (China to Nepal) — starting..."
echo "  Keep this window open while using the app."
echo "============================================================"

if ! command -v python3 >/dev/null 2>&1; then
  echo "[SETUP NEEDED] Install Python once from https://www.python.org/downloads/ then open this file again."
  read -p "Press Enter to close..."
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "[SETUP NEEDED] Install Node.js (LTS) once from https://nodejs.org/ then open this file again."
  read -p "Press Enter to close..."
  exit 1
fi

[ -d .venv ] || python3 -m venv .venv
if [ ! -f .venv/.installed ]; then
  echo "First run: downloading backend libraries (one time)..."
  .venv/bin/pip install -r backend/requirements.txt || { read -p "Install failed. Press Enter..."; exit 1; }
  touch .venv/.installed
fi
if [ ! -d frontend/node_modules ]; then
  echo "First run: downloading dashboard libraries (one time)..."
  (cd frontend && npm install --no-audit --no-fund)
fi
if [ ! -d frontend/.next ]; then
  echo "First run: preparing the dashboard (one time)..."
  (cd frontend && npm run build)
fi

echo "Starting the engine..."
(cd backend && ../.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000) &
API_PID=$!
trap "kill $API_PID 2>/dev/null" EXIT
sleep 4
open http://localhost:3000
echo ""
echo "Login:  admin@example.com  /  ChangeMe123!"
echo "To STOP: close this window (or press Ctrl+C)."
echo ""
(cd frontend && npm start)
