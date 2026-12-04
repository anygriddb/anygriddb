#!/usr/bin/env bash
# What the instance offers over TLS, read by testssl.sh (GPL-2.0, its
# image pinned by digest) on the stack scripts/verify/stack.sh started:
# every check it makes, then every suite of every protocol. The instance's
# own authority is trusted as a client is told to trust it
# (docs/operations.md, Install). It fails on a protocol below TLS 1.2, a
# suite without AEAD over TLS 1.2, a weak key, or a finding of medium
# severity or above that scripts/verify/verdicts.mjs does not accept, and
# prints counts only.
#
#   scripts/verify/tls.sh
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
here="$root/scripts/verify"
image="ghcr.io/testssl/testssl.sh:3.2@sha256:4f300dd51db6bd523f7c79aff7f5dc9b03faefe56e0822f493c2cecc8680fe25"
eval "$("$here/stack.sh" env)"

# testssl.sh sees this folder alone, not the stack's, which holds its
# secrets: the authority, and what it writes.
out="$VERIFY_DIR/tls"
rm -rf "$out"
mkdir -p "$out"
chmod 777 "$out"
cp "$VERIFY_CA" "$out/authority.crt"
chmod 644 "$out/authority.crt"

testssl() {
  # What it prints holds its findings: it stays on this machine. The
  # image's own OpenSSL on every architecture: the older one it carries for
  # x86-64 cannot read the authority's name constraints (localhost and the
  # loopback addresses only) and calls the chain untrusted. Protocols
  # below TLS 1.2 are still read, through its own sockets.
  docker run --rm --network host --volume "$out:/verify" "$image" \
    --openssl /usr/bin/openssl \
    --quiet --color 0 --warnings off --add-ca /verify/authority.crt \
    "$@" "$VERIFY_URL" >>"$out/testssl.log" 2>&1 || true
}

testssl --jsonfile /verify/checks.json
testssl --cipher-per-proto --jsonfile /verify/protocols.json

echo "testssl.sh 3.2.5 ($image), against $VERIFY_URL"
for report in checks protocols; do
  if [[ ! -s "$out/$report.json" ]]; then
    echo "testssl.sh wrote no report ($report)." >&2
    exit 1
  fi
done
node "$here/verdicts.mjs" tls "$out/checks.json" "$out/protocols.json"
