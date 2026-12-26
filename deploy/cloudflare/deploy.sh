#!/bin/sh
# Builds and deploys everything. Extra arguments go to wrangler, e.g. --dry-run.
set -eu
: "${DATABASE_URL:?set DATABASE_URL to a Postgres that Cloudflare can reach}"
cd "$(dirname "$0")"

# New signing key and site tokens on every deploy, kept only by Cloudflare. The
# Worker restarts any container that still holds the old ones.
secrets=$(mktemp)
trap 'rm -f "$secrets"' EXIT
node ../../tools/dev/keys.ts "$secrets"
printf "DATABASE_URL='%s'\n" "$DATABASE_URL" >> "$secrets"

wrangler deploy --secrets-file "$secrets" --containers-rollout immediate "$@"
