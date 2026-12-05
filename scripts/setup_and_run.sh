#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$ROOT_DIR/app"
VENV_DIR="$ROOT_DIR/.venv"
SKIP_DATA=0
DOWNLOAD_ARGS=()

usage() {
  cat <<'EOF'
Usage: ./scripts/setup_and_run.sh [--skip-data] [download options]

Prepare Python and frontend dependencies, download historical data, then start
Vite. The default data download can take a long time and use significant disk
space on a fresh checkout.

Options:
  --skip-data     Skip the historical data download (use already-downloaded data)
  -h, --help      Show this help

All other options are passed to scripts/download_data.py, for example:
  --start 2026-03-01 --end 2026-03-31 --skip-news
EOF
}

while (($#)); do
  case "$1" in
    --skip-data)
      SKIP_DATA=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      DOWNLOAD_ARGS+=("$1")
      shift
      ;;
  esac
done

for command in python3 node npm; do
  if ! command -v "$command" >/dev/null 2>&1; then
    printf 'Missing required command: %s\nInstall Python 3.10+ and Node.js 20+ first.\n' "$command" >&2
    exit 1
  fi
done

if [[ ! -d "$VENV_DIR" ]]; then
  python3 -m venv "$VENV_DIR"
fi
"$VENV_DIR/bin/python" -m pip install -r "$ROOT_DIR/scripts/requirements.txt"

if [[ ! -x "$APP_DIR/node_modules/.bin/vite" ]]; then
  (cd "$APP_DIR" && npm install)
fi

if (( ! SKIP_DATA )); then
  if ((${#DOWNLOAD_ARGS[@]})); then
    "$VENV_DIR/bin/python" "$ROOT_DIR/scripts/download_data.py" "${DOWNLOAD_ARGS[@]}"
  else
    "$VENV_DIR/bin/python" "$ROOT_DIR/scripts/download_data.py"
  fi
fi

printf '\nStarting the Forex Simulator. Press Ctrl+C to stop.\n'
cd "$APP_DIR"
exec npm run dev -- --host 127.0.0.1
