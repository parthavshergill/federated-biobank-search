#!/bin/sh
# Builds and deploys everything. Extra arguments go to wrangler, e.g. --dry-run.
set -eu
cd "$(dirname "$0")"

pnpm --dir ../.. build

# New signing key and site tokens on every deploy, kept only by Cloudflare. The
# Worker restarts any container that still holds the old ones.
secrets=$(mktemp)
trap 'rm -f "$secrets" "$secrets.all"' EXIT
node ../../tools/dev/keys.ts "$secrets.all"
grep -E '^(HUB_PRIVATE_KEY|HUB_PUBLIC_KEY|SITES)=' "$secrets.all" > "$secrets"

case " $* " in
  *" --dry-run "*) ;;
  *)
    db=federated-biobank-search
    wrangler d1 info "$db" > /dev/null 2>&1 || wrangler d1 create "$db"
    bucket=federated-biobank-search-audit
    wrangler r2 bucket info "$bucket" > /dev/null 2>&1 || wrangler r2 bucket create "$bucket"
    wrangler d1 migrations apply "$db" --remote
    ;;
esac
wrangler deploy --secrets-file "$secrets" --containers-rollout immediate "$@"
