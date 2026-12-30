#!/usr/bin/env bash
# Starts the mock model and the release server for the perf checks.
#   scripts/perf/serve.sh start   (needs DATABASE_URL; Postgres must be up)
#   scripts/perf/serve.sh stop
# Settings (all optional): SERVER_BIN, PERF_PORT (8099), MOCK_PORT (9931),
# WEB_DIR (web/dist/client), PERF_TMP (/tmp/lovecode-perf).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PERF_TMP=${PERF_TMP:-/tmp/lovecode-perf}
PERF_PORT=${PERF_PORT:-8099}
MOCK_PORT=${MOCK_PORT:-9931}
SERVER_BIN=${SERVER_BIN:-$ROOT/server/target/release/server}
WEB_DIR=${WEB_DIR:-$ROOT/web/dist/client}
mkdir -p "$PERF_TMP"

stop() {
  for f in server mock; do
    if [[ -f $PERF_TMP/$f.pid ]]; then kill "$(cat "$PERF_TMP/$f.pid")" 2>/dev/null || true; rm -f "$PERF_TMP/$f.pid"; fi
  done
}

case "${1:-start}" in
  stop) stop ;;
  start)
    stop
    : "${DATABASE_URL:?DATABASE_URL is required}"
    node "$ROOT/scripts/perf/mock-llm.mjs" "$MOCK_PORT" >"$PERF_TMP/mock.log" 2>&1 &
    echo $! >"$PERF_TMP/mock.pid"
    mkdir -p "$PERF_TMP/workspaces"
    # Uploads fall back to ./local-uploads, so run from the temp folder.
    (cd "$PERF_TMP" && exec env \
      LOVECODE_API_BIND=127.0.0.1:$PERF_PORT \
      LOVECODE_JWT_SECRET=perf-check-secret-not-for-production-0123456789 \
      LOVECODE_MIGRATE=1 \
      LOVECODE_WEB_DIR="$WEB_DIR" \
      LOVECODE_WEB_ORIGIN=http://127.0.0.1:$PERF_PORT \
      LOVECODE_WORKSPACE_ROOT="$PERF_TMP/workspaces" \
      LOVECODE_DEEPSEEK_BASE_URL=http://127.0.0.1:$MOCK_PORT \
      RUST_LOG=${RUST_LOG:-warn} \
      "$SERVER_BIN" >"$PERF_TMP/server.log" 2>&1) &
    echo $! >"$PERF_TMP/server.pid"
    for _ in $(seq 1 100); do
      if curl -fsS "http://127.0.0.1:$PERF_PORT/healthz" >/dev/null 2>&1; then
        echo "server pid $(cat "$PERF_TMP/server.pid") on http://127.0.0.1:$PERF_PORT"
        exit 0
      fi
      sleep 0.2
    done
    echo "server did not start:"; cat "$PERF_TMP/server.log"; stop; exit 1 ;;
  *) echo "usage: $0 start|stop"; exit 2 ;;
esac
