#!/usr/bin/env bash
# Every budget check, the same way CI runs them (.github/workflows/budgets.yml).
# Build first: `npm run build` in web/ and `cargo build --release` in server/.
#   DATABASE_URL=postgres://... PERF_DEPS=/path/with/puppeteer-core scripts/perf/run-all.sh
# Fails (exit 1) when any number is over its budget in budgets.json.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
status=0
node scripts/perf/web-size.mjs || status=1
node scripts/perf/server-size.mjs || status=1
scripts/perf/serve.sh start || exit 1
SERVER_PID=$(cat "${PERF_TMP:-/tmp/lovecode-perf}/server.pid") node scripts/perf/load.mjs || status=1
node scripts/perf/pages.mjs || status=1
scripts/perf/serve.sh stop
if [[ $status -ne 0 ]]; then echo; echo "Some budgets failed (tables above)."; fi
exit $status
