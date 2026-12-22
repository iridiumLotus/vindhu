#!/bin/sh
# First start of the database: the API's own login (see api-role.psql).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -v pw="$API_DB_PASSWORD" \
  -f /docker-entrypoint-initdb.d/api-role.psql
