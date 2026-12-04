#!/usr/bin/env bash
# Upgrades a published release to the image under test, as
# docs/operations.md has an operator do it, and checks nothing was lost.
# For each version: its own Compose files and image pin, fetched as the
# guide fetches them; started and filled (scripts/verify/fixture.mjs:
# fields of most types, rows, a link, a view, a shared link, files);
# everything read back; stopped; the candidate started on the same
# volumes with the checkout's Compose files; then /ready, the version it
# reports, everything read again and compared, and a row written.
#
#   scripts/verify/upgrade.sh 0.21.2 0.21.1 0.21.0
#
# VERIFY_IMAGE names the candidate (anygriddb:local), VERIFY_PROJECT the
# prefix of the stacks' projects (anygriddb-verify), VERIFY_PORT their
# port. VERIFY_VERSION is the version the candidate must report
# (package.json's by default), VERIFY_COMMIT the commit, when it is set.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
here="$root/scripts/verify"
candidate="${VERIFY_IMAGE:-anygriddb:local}"
prefix="${VERIFY_PROJECT:-anygriddb-verify}"
expected="${VERIFY_VERSION:-$(sed -n 's/^  "version": *"\([^"]*\)".*/\1/p' "$root/package.json" | head -n 1)}"
repository="https://github.com/anygriddb/anygriddb"
files="https://raw.githubusercontent.com/anygriddb/anygriddb"

if [[ "$#" -eq 0 ]]; then
  echo "usage: scripts/verify/upgrade.sh <version>…" >&2
  exit 2
fi

semver='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
for version in "$@"; do
  if [[ "$version" != --one ]] && ! [[ "$version" =~ $semver ]]; then
    echo "Not a released version: $version" >&2
    exit 2
  fi
done

upgrade() {
  local version="$1"
  local project="${prefix}-from-${version//./-}"
  local dir="$root/data/verify/$project"
  local release="$root/data/verify/release-$version"
  export VERIFY_PROJECT="$project" VERIFY_DIR="$dir"

  echo "== $version: installed by its own guide"
  mkdir -p "$release"
  local fetch=(curl --fail --silent --show-error --proto "=https" --location --proto-redir "=https")
  "${fetch[@]}" -o "$release/compose.yml" "$files/v$version/docker/compose.yml"
  "${fetch[@]}" -o "$release/compose.s3.yml" "$files/v$version/docker/compose.s3.yml"
  "${fetch[@]}" -o "$release/image-pin.env" "$repository/releases/download/v$version/image-pin.env"
  local image digest
  image="$(sed -n 's/^ANYGRIDDB_IMAGE=//p' "$release/image-pin.env")"
  digest="$(sed -n 's/^ANYGRIDDB_DIGEST=//p' "$release/image-pin.env")"
  if ! [[ "$image" == "ghcr.io/anygriddb/anygriddb:$version" && "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    echo "The pin of $version names no image of this project." >&2
    return 1
  fi

  "$here/stack.sh" down
  VERIFY_IMAGE="$image@$digest" VERIFY_DOCKER="$release" "$here/stack.sh" up
  eval "$("$here/stack.sh" env)"
  local old_reported
  old_reported="$(VERIFY_DOCKER="$release" "$here/stack.sh" compose exec -T app anygriddb version)"
  echo "$old_reported"
  NODE_EXTRA_CA_CERTS="$VERIFY_CA" node "$here/fixture.mjs" snapshot >"$dir/before.json"
  VERIFY_DOCKER="$release" "$here/stack.sh" stop

  echo "== $version → the candidate, on the same volumes"
  VERIFY_IMAGE="$candidate" "$here/stack.sh" up
  curl --fail --silent --show-error --cacert "$VERIFY_CA" "$VERIFY_URL/ready"
  echo
  local reported
  reported="$("$here/stack.sh" compose exec -T app anygriddb version)"
  echo "$reported"
  if ! grep -Fq "AnyGridDB $expected " <<<"$reported"; then
    echo "The candidate reports another version than $expected." >&2
    return 1
  fi
  if [[ -n "${VERIFY_COMMIT:-}" ]] && ! grep -Fq "commit ${VERIFY_COMMIT:0:12}" <<<"$reported"; then
    echo "The candidate reports another commit than ${VERIFY_COMMIT:0:12}." >&2
    return 1
  fi
  NODE_EXTRA_CA_CERTS="$VERIFY_CA" node "$here/fixture.mjs" snapshot >"$dir/after.json"
  node "$here/fixture.mjs" compare "$dir/before.json" "$dir/after.json"
  # And it takes a write on what it kept.
  curl --fail --silent --show-error --cacert "$VERIFY_CA" \
    -H "Authorization: Bearer $VERIFY_API_TOKEN" -H "Content-Type: application/json" \
    -d '{"records":[{"fields":{"title":"Written after the upgrade"}}]}' \
    "$VERIFY_URL/api/v1/tables/$VERIFY_TABLE_ID/records" >/dev/null
  echo "$version upgraded with everything kept."
}

if [[ "$1" == --one ]]; then
  upgrade "$2"
  exit 0
fi

failed=()
for version in "$@"; do
  project="${prefix}-from-${version//./-}"
  # Each in a process of its own, which stops at its first failure.
  if ! "${BASH_SOURCE[0]}" --one "$version"; then
    failed+=("$version")
    echo "The upgrade from $version failed: what the stack said." >&2
    VERIFY_PROJECT="$project" VERIFY_DIR="$root/data/verify/$project" \
      "$here/stack.sh" logs >&2 || true
  fi
  VERIFY_PROJECT="$project" VERIFY_DIR="$root/data/verify/$project" \
    "$here/stack.sh" down
done

if [[ "${#failed[@]}" -gt 0 ]]; then
  echo "Upgrades that failed: ${failed[*]}" >&2
  exit 1
fi
echo "Every upgrade kept its data: $*"
