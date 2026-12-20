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
# Where sign-in codes are emailed from, e.g. an SMTP account:
# SMTP_URL=smtps://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:465
SMTP_URL=
MAIL_FROM=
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
mkdir -p generated
envsubst < homeserver.yaml.template > generated/homeserver.yaml
# Synapse runs as uid 991 and is the only one that should read the secrets in this file.
chown 991:991 generated/homeserver.yaml 2>/dev/null && chmod 600 generated/homeserver.yaml || chmod 644 generated/homeserver.yaml

docker compose up -d --build --remove-orphans
docker compose ps
