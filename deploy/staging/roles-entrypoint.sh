#!/bin/sh
# Migrate step (staging and production): check the database's environment marker, apply migrations as the owner role, then
# create the login roles and set the marker. Exits non-zero on any failure, so "app" never starts on a half-prepared database.
set -eu
: "${DATABASE_URL:?}" "${DEPLOY_ENV:?}"
# Refuse before migrating: a stack pointed at another environment's database must not change its schema (DEC-125, DEC-213).
# A fresh database (no marker table or row yet) passes; roles.sh writes the marker after the migrations.
cd /app/migrate
node --input-type=module -e '
import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
try {
  const t = (await c.query("select to_regclass($1) as t", ["public.platform_environment"])).rows[0].t;
  const cur = t ? (await c.query("select deploy_env from public.platform_environment where id = 1")).rows[0]?.deploy_env : undefined;
  if (cur && cur !== process.env.DEPLOY_ENV) {
    throw new Error(`REFUSED: database platform_environment is ${cur}, this stack is ${process.env.DEPLOY_ENV}; nothing migrated`);
  }
} finally {
  await c.end();
}
'
echo "migrate: applying migrations"
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /app/migrate/src/db/migrate.ts
echo "migrate: login roles and environment marker"
sh /app/deploy/roles.sh
echo "migrate: done"
