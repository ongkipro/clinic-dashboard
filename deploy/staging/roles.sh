#!/bin/sh
# Login roles for staging and production (deploy/production/compose.yaml), after migrations (which create the NOLOGIN group roles clinic_app, clinic_auth,
# clinic_vendor, clinic_operator, clinic_executor and revoke CONNECT/TEMPORARY from PUBLIC).
# Each login is a member of exactly one group, as assertAppRole (src/db/rls/context.ts) and, for clinic_executor_login,
# assertExecutorRole (src/modules/import/executor.ts) require: no other membership, no CREATE/TEMPORARY, owns nothing.
# Idempotent: passwords are re-set on every deploy.
# Also writes the database half of the dual environment marker (DEC-125): platform_environment = DEPLOY_ENV (staging or
# production). It never overwrites a marker that names another environment, so a staging stack pointed at a production database fails.
# Uses node + pg from the migrate image (no psql there). Passwords come only from the environment.
set -eu
: "${DATABASE_URL:?}" "${APP_DB_PASSWORD:?}" "${AUTH_DB_PASSWORD:?}" "${VENDOR_DB_PASSWORD:?}" "${OPERATOR_DB_PASSWORD:?}" "${EXECUTOR_DB_PASSWORD:?}" "${DEPLOY_ENV:?}"
cd /app/migrate
node --input-type=module -e '
import pg from "pg";
const env = process.env;
if (env.DEPLOY_ENV !== "staging" && env.DEPLOY_ENV !== "production") throw new Error("roles.sh is for DEPLOY_ENV=staging or production only");
const logins = [
  ["clinic_app_login", "clinic_app", env.APP_DB_PASSWORD],
  ["clinic_auth_login", "clinic_auth", env.AUTH_DB_PASSWORD],
  ["clinic_vendor_login", "clinic_vendor", env.VENDOR_DB_PASSWORD],
  ["clinic_operator_login", "clinic_operator", env.OPERATOR_DB_PASSWORD],
  // PR-56 lifecycle executor (worker) and Impor Pasien stage/apply (app): EXECUTOR_DATABASE_URL (HYG-AUDIT-77).
  ["clinic_executor_login", "clinic_executor", env.EXECUTOR_DB_PASSWORD],
];
const c = new pg.Client({ connectionString: env.DATABASE_URL });
await c.connect();
try {
  await c.query("begin");
  const db = (await c.query("select quote_ident(current_database()) as d")).rows[0].d;
  for (const [login, group, password] of logins) {
    if (!password || password.length < 24) throw new Error(`password for ${login} is missing or too short`);
    // It is placed unescaped in a postgres:// URL (compose): "/", "@", ":" or "#" would break the connection string of the app.
    if (!/^[A-Za-z0-9_-]+$/.test(password)) throw new Error(`password for ${login} must use only A-Z a-z 0-9 _ - (openssl rand -hex 32)`);
    const exists = (await c.query("select 1 from pg_roles where rolname = $1", [login])).rowCount === 1;
    const q = (s) => c.query(s);
    const lit = (await c.query("select quote_literal($1) as l", [password])).rows[0].l;
    await q(`${exists ? "ALTER" : "CREATE"} ROLE ${login} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${lit}`);
    // Exactly one group: revoke any other membership a previous run might have left.
    const others = (await c.query(
      "select quote_ident(g.rolname) as rolname from pg_auth_members m join pg_roles g on g.oid = m.roleid join pg_roles u on u.oid = m.member where u.rolname = $1 and g.rolname <> $2",
      [login, group])).rows;
    for (const o of others) await q(`REVOKE ${o.rolname} FROM ${login}`);
    await q(`GRANT ${group} TO ${login}`);
    await q(`GRANT CONNECT ON DATABASE ${db} TO ${login}`);
    console.log(`  ${login}: member of ${group} only`);
  }
  const cur = (await c.query("select deploy_env from public.platform_environment where id = 1")).rows[0]?.deploy_env;
  if (cur && cur !== env.DEPLOY_ENV) {
    throw new Error(`REFUSED: database platform_environment is ${cur}, refusing to overwrite with ${env.DEPLOY_ENV}`);
  }
  await c.query(
    "insert into public.platform_environment (id, deploy_env, set_at) values (1, $1, clock_timestamp()) on conflict (id) do nothing",
    [env.DEPLOY_ENV]);
  console.log(`  platform_environment = ${env.DEPLOY_ENV}`);
  await c.query("commit");
} catch (e) {
  await c.query("rollback").catch(() => {});
  throw e;
} finally {
  await c.end();
}
'
