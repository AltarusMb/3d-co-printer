#!/usr/bin/env bash
# Avvia l'app in locale per provarla: http://localhost:8791
# Il database di prova sta nella home (fuori da OneDrive).
set -e
cd "$(dirname "$0")"
VENV="$HOME/venv-stampante"
[ -x "$VENV/bin/uvicorn" ] || { python3 -m venv "$VENV"; "$VENV/bin/pip" install -q -r requirements.txt; }
export STAMPANTE_DB="${STAMPANTE_DB:-$HOME/stampante-dev.db}" STAMPANTE_COOKIE_SECURE=0 STAMPANTE_DOCS=1
[ -f "$STAMPANTE_DB" ] || "$VENV/bin/python" crea_utenti.py
exec "$VENV/bin/uvicorn" app.main:crea_app --factory --host 127.0.0.1 --port 8791
