#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DASHBOARD_DIR="$REPO_ROOT/dashboard"

echo "[build-dashboard] Stopping any running dashboard / Vite processes..."
pkill -f "vite.*$DASHBOARD_DIR|$DASHBOARD_DIR.*vite" 2>/dev/null || true
pkill -f "[n]ode.*vite" 2>/dev/null || true

echo "[build-dashboard] Building dashboard in $DASHBOARD_DIR..."
cd "$DASHBOARD_DIR"
npm run build
echo "[build-dashboard] Dashboard build succeeded."
echo "[build-dashboard] Starting and opening dashboard at http://localhost:4173..."
npm run preview -- --port 4173 --open
