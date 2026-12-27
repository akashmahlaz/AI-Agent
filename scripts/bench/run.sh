#!/bin/sh
# Runs the coding agent's benchmark on the server and prints the score.
#
#   LOVECODE_URL=https://ai-agent.fireclaw.in LOVECODE_TOKEN=<API token from Settings>
#   sh scripts/bench/run.sh MODEL [SUITE] [REPEATS] [LABEL]   start a run and follow it
#   sh scripts/bench/run.sh --show ID                          one run, task by task
#   sh scripts/bench/run.sh --list                             every run, newest first
#
# MODEL is provider/model as the model picker has it, for example a custom
# provider's id and model. Needs curl and jq.
set -eu
: "${LOVECODE_URL:?set LOVECODE_URL}" "${LOVECODE_TOKEN:?set LOVECODE_TOKEN}"
api() { curl -fsS -H "Authorization: Bearer $LOVECODE_TOKEN" -H 'Content-Type: application/json' "$@"; }

show() {
  api "$LOVECODE_URL/bench/runs/$1" | jq -r '
    "\(.model)  \(.suite)  \(.status)  \(.label // "")",
    (.summary | "passed \(.passed)/\(.finished) (\(((.passRate // 0) * 100) | floor)%)  median \((.medianMs // 0) / 1000 | floor)s  p90 \((.p90Ms // 0) / 1000 | floor)s  first token \((.medianFirstTokenMs // 0))ms  tokens \(.promptTokens)+\(.completionTokens) (cached \(.cachedTokens))  model \(.modelMs / 1000 | floor)s  tools \(.toolMs / 1000 | floor)s"),
    "",
    (.attempts[] | "\(.status | .[0:7])\t\(.task)#\(.attempt)\t\((.durationMs // 0) / 1000 | floor)s\tcalls \(.modelCalls // 0)\ttools \(.toolCalls // 0)\ttokens \((.promptTokens // 0) + (.completionTokens // 0))")'
}

case "${1:-}" in
  --list) api "$LOVECODE_URL/bench/runs" | jq -r '.runs[] | "\(.id)  \(.createdAt[0:16])  \(.model)  \(.status)  \(.summary.passed)/\(.summary.finished)  \(.label // "")"'; exit ;;
  --show) show "$2"; exit ;;
  "") sed -n '2,10p' "$0"; exit 1 ;;
esac

body=$(jq -n --arg m "$1" --arg s "${2:-core}" --argjson r "${3:-1}" --arg l "${4:-}" '{model:$m, suite:$s, repeats:$r, label:($l | select(. != ""))}')
id=$(api -X POST "$LOVECODE_URL/bench/runs" -d "$body" | jq -r .id)
echo "benchmark $id started"
while :; do
  sleep 20
  s=$(api "$LOVECODE_URL/bench/runs/$id")
  st=$(echo "$s" | jq -r .status)
  echo "$s" | jq -r '"  \(.summary.finished)/\(.summary.attempts) done, \(.summary.passed) passed"'
  [ "$st" = running ] || break
done
show "$id"
