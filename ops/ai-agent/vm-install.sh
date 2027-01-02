#!/usr/bin/env bash
# Run on the VM as root: install or update the lovecode preview from a release
# tarball next to Postgres, as its own systemd service on 127.0.0.1.
# It lives beside agenticd and does not touch it.
# Usage: bash vm-install.sh /tmp/lovecode.tgz https://lovecode.in [lovecode.in]
# The third is the domain whose names (`p-<token>.<domain>`) show previews.
# /tmp/lovecode-kit.tgz, when it is there, becomes the new kit (ops/kit.sh).
set -euo pipefail
TARBALL=${1:?tarball path}
PUBLIC_URL=${2:?public https URL}
PREVIEW_DOMAIN=${3:-}
KIT=/opt/lovecode-kit
PORT=${LOVECODE_PORT:-8090}
APP=/opt/lovecode
DATA=/var/lib/lovecode
ENV_DIR=/etc/lovecode
ENV_FILE=$ENV_DIR/lovecode.env

export DEBIAN_FRONTEND=noninteractive
# postgresql for data, git to clone and push repos, bubblewrap to sandbox
# the agent's shell commands.
if ! command -v psql >/dev/null || ! command -v pg_lsclusters >/dev/null \
  || ! command -v git >/dev/null || ! command -v bwrap >/dev/null; then
  apt-get update -q
  apt-get install -yq postgresql git bubblewrap
fi
systemctl enable --now postgresql >/dev/null

# One-time move from the old name. Safe to run again.
if id -u operon >/dev/null 2>&1; then
  systemctl stop operon.service 2>/dev/null || true
  systemctl disable operon.service 2>/dev/null || true
  if ! getent group lovecode >/dev/null 2>&1; then
    groupmod -n lovecode operon
  fi
  if ! id -u lovecode >/dev/null 2>&1; then
    usermod -l lovecode -d "$DATA" -s /usr/sbin/nologin operon
  fi
fi

id lovecode >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin lovecode

# Stop the old unit before moving its files and renaming its database.
if systemctl is-active --quiet operon.service 2>/dev/null; then
  systemctl stop operon.service
fi
systemctl disable operon.service 2>/dev/null || true
rm -f /etc/systemd/system/operon.service

install -d -m 0750 -g lovecode "$ENV_DIR"
if [[ -d /etc/operon ]]; then
  shopt -s nullglob
  for f in /etc/operon/*.env; do
    b=$(basename "$f")
    [[ "$b" == "operon.env" ]] && b="lovecode.env"
    if [[ ! -e "$ENV_DIR/$b" ]]; then
      mv "$f" "$ENV_DIR/$b"
    fi
  done
  shopt -u nullglob
  rm -rf /etc/operon
fi

if [[ -d /opt/operon && ! -e /opt/lovecode ]]; then
  mv /opt/operon /opt/lovecode
fi
rm -rf /opt/operon
if [[ -d /var/lib/operon && ! -e /var/lib/lovecode ]]; then
  mv /var/lib/operon /var/lib/lovecode
fi
rm -rf /var/lib/operon

# Old env names and the old database name become lovecode's.
shopt -s nullglob
for f in "$ENV_DIR"/*.env; do
  sed -i -E 's/^OPERON_/LOVECODE_/' "$f"
done
shopt -u nullglob
if [[ -f "$ENV_FILE" ]]; then
  sed -i -E 's#(postgres://)operon(:|@)#\1lovecode\2#; s#/operon($|[?])#/lovecode\1#' "$ENV_FILE"
fi

psql_q() { sudo -u postgres psql -tAc "$1"; }
if [[ "$(psql_q "select 1 from pg_roles where rolname='operon'")" == "1" && "$(psql_q "select 1 from pg_roles where rolname='lovecode'")" != "1" ]]; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q -c "ALTER ROLE operon RENAME TO lovecode;"
fi
if [[ "$(psql_q "select 1 from pg_database where datname='operon'")" == "1" && "$(psql_q "select 1 from pg_database where datname='lovecode'")" != "1" ]]; then
  sudo -u postgres psql -q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='operon' and pid <> pg_backend_pid();" >/dev/null
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q -c 'ALTER DATABASE operon RENAME TO lovecode;'
fi

install -d -o lovecode -g lovecode -m 0750 "$DATA" "$DATA/workspaces" "$DATA/local_uploads"

# Database and secrets are created once and kept across deploys.
if [[ ! -f "$ENV_FILE" ]]; then
  DB_PASS=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)
  JWT=$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48)
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'lovecode') THEN
    CREATE ROLE lovecode LOGIN PASSWORD '$DB_PASS';
  END IF;
END \$\$;
SQL
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='lovecode'" | grep -q 1 \
    || sudo -u postgres createdb -O lovecode lovecode
  umask 027
  cat > "$ENV_FILE" <<ENV
DATABASE_URL=postgres://lovecode:$DB_PASS@127.0.0.1:5432/lovecode
LOVECODE_JWT_SECRET=$JWT
ENV
fi
chown root:lovecode "$ENV_FILE" && chmod 0640 "$ENV_FILE"

# Settings that may change per deploy live in a second file.
cat > "$ENV_DIR/deploy.env" <<ENV
LOVECODE_API_BIND=127.0.0.1:$PORT
LOVECODE_WEB_DIR=$APP/web
LOVECODE_WEB_ORIGIN=$PUBLIC_URL
LOVECODE_PUBLIC_URL=$PUBLIC_URL
LOVECODE_OAUTH_REDIRECT_BASE=$PUBLIC_URL
LOVECODE_COOKIE_SECURE=true
LOVECODE_MIGRATE=1
LOVECODE_WORKSPACE_ROOT=$DATA/workspaces
LOVECODE_KIT_DIR=$KIT
LOVECODE_PREVIEW_DOMAIN=$PREVIEW_DOMAIN
# A running app takes about 500 MB, and the first GB is for everything else.
LOVECODE_PREVIEW_MAX=$(awk '/MemTotal/ {n = int(($2 / 1048576 - 1) * 2); print (n < 1 ? 1 : n > 40 ? 40 : n)}' /proc/meminfo)
# A browser an agent looks with takes about 300 MB, for a few minutes.
LOVECODE_BROWSER_MAX=$(awk '/MemTotal/ {n = int($2 / 1048576 / 4); print (n < 1 ? 1 : n > 12 ? 12 : n)}' /proc/meminfo)
RUST_LOG=info
ENV
chown root:lovecode "$ENV_DIR/deploy.env" && chmod 0640 "$ENV_DIR/deploy.env"

# The Connect GitHub button reuses the GitHub App that aos (agenticd) already
# made on this VM, unless the deploy passed an app of its own. Refreshed on
# every deploy, so reconnecting GitHub in aos carries over.
GH_ENV=$ENV_DIR/github.env
AOS_GH=/var/lib/agenticos/github.json
if [[ ! -s "$GH_ENV" ]] || head -1 "$GH_ENV" | grep -q '^# from aos'; then
  if [[ -f "$AOS_GH" ]] && python3 - "$AOS_GH" "$GH_ENV" <<'PY'
import base64, json, os, sys
app = (json.load(open(sys.argv[1])) or {}).get("app") or {}
need = ("id", "slug", "client_id", "client_secret", "pem")
if not all(app.get(k) for k in need):
    sys.exit(1)
old = os.umask(0o027)
with open(sys.argv[2], "w") as f:
    f.write("# from aos (/var/lib/agenticos/github.json)\n")
    f.write(f"LOVECODE_GITHUB_APP_ID={app['id']}\n")
    f.write(f"LOVECODE_GITHUB_APP_SLUG={app['slug']}\n")
    f.write("LOVECODE_GITHUB_APP_PRIVATE_KEY=" + base64.b64encode(app["pem"].encode()).decode() + "\n")
    f.write(f"GITHUB_CLIENT_ID={app['client_id']}\n")
    f.write(f"GITHUB_CLIENT_SECRET={app['client_secret']}\n")
os.umask(old)
print("GitHub App: reusing aos app", app["slug"])
PY
  then
    chown root:lovecode "$GH_ENV" && chmod 0640 "$GH_ENV"
  else
    echo "GitHub App: none found in aos (connect GitHub in aos first, or set the LOVECODE_GITHUB_* secrets)"
  fi
else
  echo "GitHub App: using the one the deploy passed"
fi

# Every env file is readable only by root and the service.
chown root:lovecode "$ENV_DIR" "$ENV_DIR"/*.env 2>/dev/null || true
chmod 0750 "$ENV_DIR"
chmod 0640 "$ENV_DIR"/*.env 2>/dev/null || true

# Unpack into a fresh folder, then swap, so a failed unpack leaves the old build.
NEW=$(mktemp -d /opt/lovecode.new.XXXXXX)
tar -xzf "$TARBALL" -C "$NEW"
chmod 0755 "$NEW" "$NEW/server"
chown -R lovecode:lovecode "$NEW"
rm -rf "$APP.old"; [[ -d "$APP" ]] && mv "$APP" "$APP.old"
mv "$NEW" "$APP"

# The kit is root's: tasks and the server only read it.
# Without room for a new one the old stays: the site matters more.
if [[ -f /tmp/lovecode-kit.tgz && $(df -Pm /opt | awk 'NR == 2 {print $4}') -lt 2500 ]]; then
  echo "Less than 2.5 GB free under /opt: the new kit was left out." >&2
  rm -f /tmp/lovecode-kit.tgz
fi
if [[ -f /tmp/lovecode-kit.tgz ]]; then
  rm -rf "$KIT.new"; mkdir -p "$KIT.new"
  tar -xzf /tmp/lovecode-kit.tgz -C "$KIT.new"
  chown -R root:root "$KIT.new"; chmod -R a+rX "$KIT.new"
  rm -rf "$KIT.old"; [[ -d "$KIT" ]] && mv "$KIT" "$KIT.old"
  mv "$KIT.new" "$KIT"
  rm -rf "$KIT.old" /tmp/lovecode-kit.tgz
fi

# What the agents' browser needs from the system, and fonts for most scripts.
# Without them the site runs as before; only the browser stays off.
if [[ -x "$KIT/chrome/chrome-headless-shell" ]] && ldd "$KIT/chrome/chrome-headless-shell" | grep -q 'not found'; then
  apt-get update -q || true
  for lib in libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0 libcups2 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0 libasound2 libexpat1 libxkbcommon0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxrandr2 libpango-1.0-0 libcairo2 fontconfig fonts-liberation fonts-noto-core fonts-noto-color-emoji; do
    # Newer Ubuntu calls some of them ...t64.
    DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends "$lib" >/dev/null 2>&1 \
      || DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends "${lib}t64" >/dev/null 2>&1 \
      || echo "Not installed: $lib" >&2
  done
  ldd "$KIT/chrome/chrome-headless-shell" | grep 'not found' >&2 || echo "The agents' browser is ready."
fi

# All but the first GB, for the server and what tasks and previews run.
MEMORY=$(awk '/MemTotal/ {n = int($2 / 1024) - 1024; print (n < 1024 ? 1024 : n)}' /proc/meminfo)
cat > /etc/systemd/system/lovecode.service <<UNIT
[Unit]
Description=lovecode preview
After=network-online.target postgresql.service
Wants=network-online.target postgresql.service

[Service]
User=lovecode
Group=lovecode
EnvironmentFile=$ENV_FILE
EnvironmentFile=$ENV_DIR/deploy.env
# The GitHub App for the Connect GitHub button: aos's app on this VM, or
# the one the deploy workflow passed.
EnvironmentFile=-$ENV_DIR/github.env
EnvironmentFile=-$ENV_DIR/email.env
EnvironmentFile=-$ENV_DIR/integrations.env
WorkingDirectory=$DATA
ExecStart=$APP/server
# Let the server give each task its own cgroup with CPU and memory caps.
Delegate=yes
Restart=on-failure
RestartSec=2
# A stop waits up to 150 s for running replies to finish (the server exits
# by itself after 160 s), so give it longer than that.
TimeoutStopSec=180
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$DATA
MemoryMax=${MEMORY}M
# Agent commands run as child processes in the sandbox. Cap how many there
# can be, and keep the server itself last in line if memory runs out.
TasksMax=512
OOMScoreAdjust=-500

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable lovecode.service >/dev/null
systemctl restart lovecode.service

for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null; then
    echo "lovecode answers on 127.0.0.1:$PORT"
    echo "readiness: $(curl -fsS "http://127.0.0.1:$PORT/readyz" || echo unavailable)"
    rm -rf "$APP.old" "$TARBALL"
    exit 0
  fi
  sleep 1
done
journalctl -u lovecode.service --no-pager -n 40 >&2
echo "lovecode did not start" >&2
exit 1
