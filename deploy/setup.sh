#!/usr/bin/env bash
# Run on the server from the repo checkout:  sudo bash deploy/setup.sh vindhu.app you@example.com
# First run creates deploy/.env with fresh random secrets. Later runs keep them.
set -euo pipefail
cd "$(dirname "$0")"

DOMAIN="${1:-}"
CONTACT_EMAIL="${2:-}"

if [ ! -f .env ]; then
  [ -n "$DOMAIN" ] || { echo "usage: setup.sh <domain> <contact-email>"; exit 1; }
  rnd() { openssl rand -base64 48 | tr -d '/+=\n' | head -c 48; }
  umask 077
  cat > .env <<ENV
DOMAIN=$DOMAIN
CONTACT_EMAIL=${CONTACT_EMAIL:-privacy@$DOMAIN}
# Required: where sign-in codes are emailed from. The API won't start without it. Example:
# SMTP_URL=smtps://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:465
SMTP_URL=
MAIL_FROM=
# Optional settings (uncomment to use):
# Public website address, for links in emails and to check where waitlist sign-ups come from.
# SITE_URL=https://$DOMAIN
# Cloudflare Turnstile secret key: protects the website's waitlist form from bots.
# TURNSTILE_SECRET=
# Comma-separated moderator emails for the dashboard at https://api.$DOMAIN/admin (empty = no dashboard).
# ADMIN_EMAILS=
# true opens the dashboard to the internet (by default it only answers the server's own network).
# ADMIN_PUBLIC=false
# Dashboard link in report emails (default: https://api.$DOMAIN/admin).
# ADMIN_URL=
# Addresses of a Cloudflare Tunnel connector or Cloudflare's proxy in front of Caddy (empty = none;
# see docs/SELF_HOSTING.md). Separate them with spaces and keep the double quotes, for example:
# TRUSTED_PROXIES="173.245.48.0/20 103.21.244.0/22"
POSTGRES_PASSWORD=$(rnd)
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

docker compose up -d --build --remove-orphans
docker compose ps
