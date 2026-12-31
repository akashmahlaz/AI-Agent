#!/usr/bin/env bash
# Add (or update) one public hostname on the existing AgenticOS Cloudflare Tunnel,
# keeping every other hostname it already serves, and point DNS at the tunnel.
# Prints the hostname on stdout, and on a second line the domain previews may
# use (`p-<token>.<domain>`), when `*.<zone>` is or can be ours.
# Needs: curl, jq, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ZONE_ID.
# Optional: ROUTE_HOST (default the zone's own name, e.g. lovecode.in), ROUTE_PORT (default 8090),
# TUNNEL_NAME (default "agenticos").
# API calls follow developers.cloudflare.com: tunnel configurations GET/PUT, DNS records.
set -euo pipefail
: "${CLOUDFLARE_API_TOKEN:?missing}" "${CLOUDFLARE_ACCOUNT_ID:?missing}" "${CLOUDFLARE_ZONE_ID:?missing}"
API=${CLOUDFLARE_API_BASE:-https://api.cloudflare.com/client/v4}
NAME=${TUNNEL_NAME:-agenticos}
PORT=${ROUTE_PORT:-8090}

cf() { # method path [json]
  local out
  if [[ $# -ge 3 ]]; then
    out=$(curl -sS --request "$1" "$API$2" --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" --json "$3")
  else
    out=$(curl -sS --request "$1" "$API$2" --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
  fi
  if [[ $(jq -r '.success' <<<"$out") != "true" ]]; then
    echo "Cloudflare API $1 $2 failed: $(jq -c '.errors' <<<"$out" 2>/dev/null || echo "$out")" >&2
    exit 1
  fi
  printf '%s' "$out"
}

ZONE_NAME=$(cf GET "/zones/$CLOUDFLARE_ZONE_ID" | jq -r '.result.name')
HOST=${ROUTE_HOST:-$ZONE_NAME}
SERVICE="http://localhost:$PORT"

TUNNEL_ID=$(cf GET "/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel?name=$NAME&is_deleted=false" | jq -r '.result[0].id // empty')
[[ -n "$TUNNEL_ID" ]] || { echo "Tunnel $NAME not found. Run the Deploy Linux engine workflow first." >&2; exit 1; }

# Keep every other hostname rule, put ours first, and the catch-all last.
CURRENT=$(cf GET "/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/configurations")
# Never take over a hostname the tunnel already sends somewhere else (the
# engine dashboard, for example).
TAKEN=$(jq -r --arg h "$HOST" --arg s "$SERVICE" '[.result.config.ingress // [] | .[] | select(.hostname == $h and .service != $s)] | length' <<<"$CURRENT")
[[ "$TAKEN" == "0" ]] || { echo "$HOST is already served by another service on this tunnel. Pick another name." >&2; exit 1; }
# Every name under the zone that nothing else has goes to the previews: the
# tunnel reads its rules in order, so it stands after the named ones. Someone
# else's wildcard, in the tunnel or in DNS, is left alone.
ANY="*.$ZONE_NAME"
TARGET="$TUNNEL_ID.cfargotunnel.com"
ANY_DNS=$(cf GET "/zones/$CLOUDFLARE_ZONE_ID/dns_records?per_page=500" | jq -c --arg w "$ANY" '[.result[] | select(.name == $w)]')
WILD=ours
[[ $(jq -r --arg w "$ANY" --arg s "$SERVICE" '[.result.config.ingress // [] | .[] | select(.hostname == $w and .service != $s)] | length' <<<"$CURRENT") == "0" ]] || WILD=theirs
[[ $(jq -r --arg c "$TARGET" '[.[] | select(.type != "CNAME" or .content != $c)] | length' <<<"$ANY_DNS") == "0" ]] || WILD=theirs
CONFIG=$(jq -c --arg h "$HOST" --arg s "$SERVICE" --arg w "$ANY" --arg any "$WILD" '
  [.result.config.ingress // [] | .[] | select(.hostname != null and .hostname != $h)] as $keep
  | ($keep | map(select(.hostname != $w))) as $named
  | (if $any == "ours" then [{hostname: $w, service: $s, originRequest: {}}] else [$keep[] | select(.hostname == $w)] end) as $rest
  | {config: {ingress: ([{hostname: $h, service: $s, originRequest: {}}] + $named + $rest + [{service: "http_status:404"}])}}' <<<"$CURRENT")
cf PUT "/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/$TUNNEL_ID/configurations" "$CONFIG" >/dev/null

# DNS: create the CNAME, or leave it if it already points at this tunnel.
# Any other record on this name is never overwritten.
EXISTING=$(cf GET "/zones/$CLOUDFLARE_ZONE_ID/dns_records?name=$HOST")
COUNT=$(jq '.result | length' <<<"$EXISTING")
if [[ "$COUNT" == "0" ]]; then
  cf POST "/zones/$CLOUDFLARE_ZONE_ID/dns_records" \
    "$(jq -nc --arg n "$HOST" --arg c "$TARGET" '{type: "CNAME", proxied: true, name: $n, content: $c}')" >/dev/null
elif [[ $(jq -r --arg c "$TARGET" '[.result[] | select(.type == "CNAME" and .content == $c)] | length' <<<"$EXISTING") != "$COUNT" ]]; then
  echo "$HOST already has a DNS record that points elsewhere. Pick another name with ROUTE_HOST." >&2
  exit 1
fi
echo "Routed $HOST -> $SERVICE" >&2
printf '%s\n' "$HOST"
if [[ "$WILD" == ours ]]; then
  if [[ $(jq length <<<"$ANY_DNS") == "0" ]]; then
    cf POST "/zones/$CLOUDFLARE_ZONE_ID/dns_records" \
      "$(jq -nc --arg n "$ANY" --arg c "$TARGET" '{type: "CNAME", proxied: true, name: $n, content: $c}')" >/dev/null
  fi
  echo "Previews at $ANY" >&2
  printf '%s\n' "$ZONE_NAME"
else
  echo "$ANY belongs to something else, so there are no previews." >&2
fi
