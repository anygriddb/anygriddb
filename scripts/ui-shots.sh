#!/usr/bin/env bash
# Every screen of the app, captured in light and dark, English and French,
# at 1440, 1024 and 390 pixels: `pnpm ui:shots [--out dir] [--only id,prefix*]
# [--widths …] [--themes …] [--locales …] [--jobs n]` (apps/web/e2e/shots.mts).
#
# It starts an instance of its own, as the journeys do: an empty
# PostgreSQL and a mail catcher (docker/compose.e2e.yml, under the Compose
# project anygriddb-shots, on the journeys' ports: not while they run),
# the app built and served by the API, filled with made-up data. All of it
# is removed at the end. The pictures land in ui-shots/ at the root, with
# an index.html that lays them out, unless --out says elsewhere.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

export POSTGRES_USER=anygriddb
POSTGRES_PASSWORD="$(
  node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))"
)"
export POSTGRES_PASSWORD
export POSTGRES_DB=anygriddb
AUTH_ENCRYPTION_KEY="$(
  node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))"
)"
export AUTH_ENCRYPTION_KEY
export DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5433/${POSTGRES_DB}"
export PUBLIC_URL="https://localhost:4010"
export PORT=4010
export TLS_DIR="$root/apps/api/data/tls-shots"
export ANYGRIDDB_SOURCES_ALLOWED_HOSTS="127.0.0.1,localhost"
export ANYGRIDDB_SOURCES_ALLOW_PLAINTEXT=true
export ANYGRIDDB_TRUSTED_PROXIES="127.0.0.1,::1"
export SMTP_HOST=127.0.0.1
export SMTP_PORT=1026
export SMTP_FROM=grid@example.org

compose=(docker compose -p anygriddb-shots -f "$root/docker/compose.yml" -f "$root/docker/compose.e2e.yml")
server=""

cleanup() {
  if [[ -n "$server" ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -rf "$TLS_DIR" "$root/apps/web/node_modules/.shots"
  "${compose[@]}" down --volumes --remove-orphans
}
trap cleanup EXIT

pnpm --filter @anygriddb/web exec playwright install chromium
"${compose[@]}" up -d db mail --wait
# The build holds the controls' gallery (/dev/ui), which a release does not.
VITE_UI_GALLERY=1 pnpm --filter @anygriddb/web build

(cd apps/api && exec pnpm exec tsx src/index.ts) >"$root/ui-shots.log" 2>&1 &
server=$!
for _ in $(seq 1 120); do
  if curl -ksf "$PUBLIC_URL/health" >/dev/null; then break; fi
  sleep 1
done
curl -ksf "$PUBLIC_URL/health" >/dev/null || {
  tail -n 30 "$root/ui-shots.log" >&2
  exit 1
}

cd apps/web
node e2e/shots.mts "$@"
