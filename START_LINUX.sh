#!/bin/bash
# Import Intelligence — one-click start for Linux.
cd "$(dirname "$0")"
echo "Starting Import Intelligence... keep this window open."
command -v python3 >/dev/null || { echo "Install Python 3 first: https://www.python.org/downloads/"; exit 1; }
command -v node >/dev/null || { echo "Install Node.js LTS first: https://nodejs.org/"; exit 1; }

[ -d .venv ] || python3 -m venv .venv
if [ ! -f .venv/.installed ]; then
  .venv/bin/pip install -r backend/requirements.txt || exit 1
  touch .venv/.installed
fi
[ -d frontend/node_modules ] || (cd frontend && npm install --no-audit --no-fund)
[ -d frontend/.next ] || (cd frontend && npm run build)

(cd backend && ../.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000) &
API_PID=$!
trap "kill $API_PID 2>/dev/null" EXIT
sleep 4
xdg-open http://localhost:3000 2>/dev/null || echo "Open http://localhost:3000 in your browser"
echo "Login: admin@example.com / ChangeMe123!  (Ctrl+C to stop)"
(cd frontend && npm start)
