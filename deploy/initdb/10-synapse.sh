#!/bin/sh
# First start of the database: Synapse's database and its own login (see synapse-role.psql).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -f /docker-entrypoint-initdb.d/synapse-role.psql
