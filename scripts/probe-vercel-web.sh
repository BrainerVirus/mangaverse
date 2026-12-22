#!/usr/bin/env bash
# Post-deploy probe for a served web channel (nightly or production) deployed on Vercel.
# The deployment must answer on its stable production URL with the shell and security
# headers, real 404s for unknown assets and server functions, and the broker's CSRF
# refusal. Usage: scripts/probe-vercel-web.sh https://<project>.vercel.app
set -euo pipefail

base=${1:-}
if [ -z "$base" ]; then
  echo "usage: $0 <https-base-url>" >&2
  exit 2
fi
base=${base%/}
case "$base" in
  https://*) ;;
  *)
    echo "::error::probe base URL must be https:// (got '$base')" >&2
    exit 2
    ;;
esac

failures=0
workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT

fail() {
  echo "::error::$1" >&2
  failures=$((failures + 1))
}

request() {
  local method=$1 path=$2 headers=$3 body=$4
  local code
  : > "$headers"
  : > "$body"
  if [ "$method" = "POST" ]; then
    code=$(curl -sS --max-time 30 -X POST -D "$headers" -o "$body" -w '%{http_code}' "$base$path") || code=000
  else
    code=$(curl -sS --max-time 30 -D "$headers" -o "$body" -w '%{http_code}' "$base$path") || code=000
  fi
  printf '%s' "$code"
}

assert_shell() {
  local path=$1 headers=$2 body=$3 code=$4
  if [ "$code" != "200" ]; then
    fail "$path: expected 200 HTML, got $code"
    return
  fi
  if ! grep -qiE '<!doctype html|<html' "$body"; then
    fail "$path: response is not an HTML shell"
  fi
  if ! grep -qi '^content-type: text/html' "$headers"; then
    fail "$path: Content-Type is not text/html"
  fi
  if ! grep -qi '^content-security-policy:.*default-src' "$headers"; then
    fail "$path: missing Content-Security-Policy with default-src"
  fi
  if ! grep -qi '^strict-transport-security:.*max-age=' "$headers"; then
    fail "$path: missing Strict-Transport-Security"
  fi
  echo "OK: $path 200 HTML with CSP and HSTS"
}

# A production alias can take a few seconds to follow the new deployment; retry the
# shell check before declaring the channel wrong.
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  headers="$workdir/root.headers"
  body="$workdir/root.body"
  code=$(request GET / "$headers" "$body")
  if [ "$code" = "200" ] && grep -qi '^content-security-policy:' "$headers"; then
    break
  fi
  if [ "$attempt" -lt 10 ]; then sleep 6; fi
done
assert_shell / "$headers" "$body" "$code"

headers="$workdir/library.headers"
body="$workdir/library.body"
code=$(request GET /library "$headers" "$body")
assert_shell /library "$headers" "$body" "$code"

headers="$workdir/asset.headers"
body="$workdir/asset.body"
code=$(request GET /assets/missing.js "$headers" "$body")
if [ "$code" = "404" ]; then
  echo "OK: /assets/missing.js 404"
else
  fail "/assets/missing.js: expected 404, got $code"
fi

headers="$workdir/manifest.headers"
body="$workdir/manifest.body"
code=$(request GET /manifest.webmanifest "$headers" "$body")
if [ "$code" = "200" ] && grep -qi '^content-type: application/manifest+json' "$headers"; then
  echo "OK: /manifest.webmanifest 200 application/manifest+json"
else
  fail "/manifest.webmanifest: expected 200 application/manifest+json, got $code"
fi

headers="$workdir/serverfn.headers"
body="$workdir/serverfn.body"
code=$(request GET /_serverFn/x "$headers" "$body")
if [ "$code" = "404" ] && grep -qi '^cache-control:.*no-store' "$headers"; then
  echo "OK: /_serverFn/x 404 no-store"
else
  fail "/_serverFn/x: expected 404 with Cache-Control no-store, got $code"
fi

# No Origin header and no X-MangaVerse-CSRF header: the broker must refuse the POST.
headers="$workdir/refresh.headers"
body="$workdir/refresh.body"
code=$(request POST /api/auth/refresh "$headers" "$body")
if [ "$code" = "403" ] && grep -qi '^cache-control:.*no-store' "$headers"; then
  echo "OK: POST /api/auth/refresh refused with 403 no-store"
else
  fail "POST /api/auth/refresh: expected 403 refusal with Cache-Control no-store, got $code"
fi

if [ "$failures" -gt 0 ]; then
  echo "::error::$failures probe check(s) failed on $base"
  exit 1
fi
echo "OK: $base passed all probes"
