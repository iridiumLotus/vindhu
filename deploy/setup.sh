#!/usr/bin/env bash
# Run on the server from the repo checkout:  sudo bash deploy/setup.sh vindhu.app you@example.com
# First run creates deploy/.env with fresh random secrets. Later runs keep them.
set -euo pipefail
cd "$(dirname "$0")"

DOMAIN="${1:-}"
CONTACT_EMAIL="${2:-}"

rnd() { openssl rand -base64 48 | tr -d '/+=\n' | head -c 48; }
if [ ! -f .env ]; then
  [ -n "$DOMAIN" ] || { echo "usage: setup.sh <domain> <contact-email>"; exit 1; }
  umask 077
  cat > .env <<ENV
DOMAIN=$DOMAIN
CONTACT_EMAIL=${CONTACT_EMAIL:-privacy@$DOMAIN}
# Required: where sign-in codes are emailed from. The API won't start without it. Example:
# SMTP_URL=smtps://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:465
SMTP_URL=
MAIL_FROM=
# Optional settings (uncomment to use):
# Public website address, for links in emails and on the privacy and terms pages.
# SITE_URL=https://$DOMAIN
# Mail domains new accounts may use, comma-separated (empty = the big providers, any = every address).
# EMAIL_PROVIDERS=
# Comma-separated moderator emails for the dashboard at https://api.$DOMAIN/admin (empty = no dashboard).
# ADMIN_EMAILS=
# true opens the dashboard to the internet (by default it only answers the server's own network).
# ADMIN_PUBLIC=false
# Dashboard link in report notices (default: https://api.$DOMAIN/admin).
# ADMIN_URL=
# Discord webhook link for report notices, instead of email (keep it secret).
# REPORT_DISCORD_WEBHOOK=
# Notifications (key files go in deploy/keys/, see docs/SELF_HOSTING.md):
# APNS_KEY_FILE=
# APNS_KEY_ID=
# APNS_TEAM_ID=
# FCM_SERVICE_ACCOUNT_FILE=
# They go out through a relay, so Apple and Google don't see this server's address (keep the secret secret) ...
# RELAY_URL=
# RELAY_SECRET=
# ... or straight from this server:
# PUSH_DIRECT=true
# APP_ID=
# Addresses of a Cloudflare Tunnel connector or Cloudflare's proxy in front of Caddy (empty = none;
# see docs/SELF_HOSTING.md). Separate them with spaces and keep the double quotes, for example:
# TRUSTED_PROXIES="173.245.48.0/20 103.21.244.0/22"
POSTGRES_PASSWORD=$(rnd)
SYNAPSE_DB_PASSWORD=$(rnd)
API_DB_PASSWORD=$(rnd)
JWT_SECRET=$(rnd)
OTP_PEPPER=$(rnd)
MATRIX_REGISTRATION_SHARED_SECRET=$(rnd)
MATRIX_PASSWORD_PEPPER=$(rnd)
INTERNAL_TOKEN=$(rnd)
MACAROON_SECRET=$(rnd)
FORM_SECRET=$(rnd)
ENV
  echo "Created deploy/.env with new secrets (back it up somewhere safe)."
fi
# Older .env files: Synapse and the API used to share the superuser login and now have their own.
# (A file edited by hand may not end in a newline: add one first, or the new line joins the last.)
for var in SYNAPSE_DB_PASSWORD API_DB_PASSWORD; do
  if ! grep -q "^$var=" .env; then
    [ -z "$(tail -c1 .env)" ] || echo >> .env
    (umask 077; echo "$var=$(rnd)" >> .env)
    echo "Added $var to deploy/.env (back it up with the rest)."
  fi
done

set -a; . ./.env; set +a
if [ -z "${SMTP_URL:-}" ]; then
  echo "Set SMTP_URL in deploy/.env first: the API needs it to email sign-in codes and won't start without it." >&2
  exit 1
fi
# The generated file holds secrets: create it readable by its owner only, then hand it to Synapse.
umask 077
mkdir -p generated
envsubst < homeserver.yaml.template > generated/homeserver.yaml
chmod 600 generated/homeserver.yaml
# Synapse runs as uid 991 and is the only one that should read the secrets in this file.
if ! chown 991:991 generated/homeserver.yaml; then
  echo "Could not give generated/homeserver.yaml to Synapse's user (uid 991). Run this script as root (sudo)." >&2
  exit 1
fi

# Synapse's and the API's own database logins: made on the database's first start, and made or
# updated here for databases from before they existed (safe to repeat). Both are stopped first: their
# tables change owner, and a running one would still be signed in with the old login.
docker compose stop synapse api 2>/dev/null || true
docker compose up -d --wait db
docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U vindhu -d postgres \
  -f /docker-entrypoint-initdb.d/synapse-role.psql
docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U vindhu -d postgres \
  -f /docker-entrypoint-initdb.d/api-role.psql

docker compose up -d --build --remove-orphans
# Synapse reads homeserver.yaml only when it starts, and changes to it don't recreate the container.
docker compose restart synapse
docker compose ps
