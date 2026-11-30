#!/usr/bin/env bash
# Runs Curzor locally for recording the demo: builds the web app and server,
# then serves everything on http://localhost:3000 with the settings in .env
# (the server reads .env from the repo root). For the live tutor without an
# API key, put CURZOR_USE_CLAUDE_CODE=1 in .env (uses your Claude Code login).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d web/node_modules ] || (cd web && npm ci --no-audit --no-fund)
[ -d server/node_modules ] || (cd server && npm ci --no-audit --no-fund)
(cd web && npm run build >/dev/null)
(cd server && npm run build >/dev/null)
if lsof -ti tcp:"${PORT:-3000}" >/dev/null 2>&1; then
  echo "Port ${PORT:-3000} is busy (docker compose down, or stop the other server first)." >&2
  exit 1
fi
echo "Curzor on http://localhost:${PORT:-3000}  (Ctrl+C to stop)"
exec node server/dist/server.mjs
