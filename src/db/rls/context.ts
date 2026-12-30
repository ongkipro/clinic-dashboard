// TEN-2: the application connects as a LOGIN role that is a member of `clinic_app`
// (no SUPERUSER, no BYPASSRLS, owns nothing, cannot create objects) and binds tenant
// context per transaction on a client it holds exclusively.
import type pg from "pg";
import { active, failedIn } from "./active";
import { hasShare, noteCommit, nothingStored, PoolBusyError, take, track } from "./share";

export const APP_GROUP_ROLE = "clinic_app";
// Better Auth's login tables only (T-006); same startup rules, other group.
export const AUTH_GROUP_ROLE = "clinic_auth";
// The vendor console (T-021): EXECUTE on the vendor_* functions only, no table privilege.
export const VENDOR_GROUP_ROLE = "clinic_vendor";
// Support-session reads (T-025, TEN-17): SELECT through operator policies only, after binding a
// session with support_session_bind on the same connection and transaction.
export const OPERATOR_GROUP_ROLE = "clinic_operator";
// Impor Data Awal and the PR-56 lifecycle executor (C-28, DEC-133, DEC-144): EXECUTE on the import/lifecycle definers only.
export const EXECUTOR_GROUP_ROLE = "clinic_executor";
export type GroupRole =
  | typeof APP_GROUP_ROLE
  | typeof AUTH_GROUP_ROLE
  | typeof VENDOR_GROUP_ROLE
  | typeof OPERATOR_GROUP_ROLE
  | typeof EXECUTOR_GROUP_ROLE;

export class UnsafeDatabaseRoleError extends Error {}

// The TEN-2 context settings. Policies read only these; none may have a session value.
export const CONTEXT_SETTINGS = [
  "app.tenant_id",
  "app.allowed_branch_ids",
  "app.active_branch_id",
  "app.staff_id",
  "app.roles",
] as const;

// Refuses to start when the connection could bypass or reshape RLS. Allow-list: the
// login (session_user) may reach exactly itself and clinic_app, so predefined roles such
// as pg_read_all_data or pg_execute_server_program are refused. Because SET ROLE /
// RESET ROLE can return to any reachable role, every reachable role is checked for
// SUPERUSER, BYPASSRLS, REPLICATION, CREATEROLE/CREATEDB, owning the database, a schema
// or a relation (owners skip RLS), CREATE or TEMPORARY on the database (effective,
// including grants to PUBLIC) or CREATE on a schema, and direct
// privileges on relations, columns, functions or schemas (all access goes through
// clinic_app). A session default for
// any app.* setting is refused because policies must fail closed outside a context.
// Call once per pool at startup.
export async function assertAppRole(
  client: pg.ClientBase,
  group: GroupRole = APP_GROUP_ROLE,
): Promise<void> {
  const { rows } = await client.query<{ role: string; problems: string[] }>(
    `with reachable as (
       select r.oid, r.rolname, r.rolsuper, r.rolbypassrls, r.rolreplication,
              r.rolcreaterole, r.rolcreatedb
       from pg_roles r where pg_has_role(session_user, r.oid, 'MEMBER')
     ),
     user_schemas as (
       select oid, nspowner from pg_namespace
       where nspname not in ('pg_catalog','information_schema')
         and nspname not like 'pg_toast%' and nspname not like 'pg_temp%'
     )
     select session_user::text as role, array_remove(array[
       (select 'member of unexpected role ' || string_agg(rolname, ', ' order by rolname)
          from reachable where rolname not in (session_user, $1)),
       case when exists (select 1 from reachable where rolsuper) then 'superuser' end,
       case when exists (select 1 from reachable where rolbypassrls) then 'bypassrls' end,
       case when exists (select 1 from reachable where rolreplication) then 'replication' end,
       case when exists (select 1 from reachable where rolcreaterole or rolcreatedb)
            then 'createrole/createdb' end,
       case when exists (select 1 from pg_database d join reachable r on r.oid = d.datdba
                         where d.datname = current_database()) then 'owns the database' end,
       case when exists (select 1 from user_schemas s join reachable r on r.oid = s.nspowner)
            then 'owns a schema' end,
       case when exists (select 1 from pg_class c join reachable r on r.oid = c.relowner
                         join user_schemas s on s.oid = c.relnamespace)
            then 'owns relations' end,
       case when exists (select 1 from reachable r
                         where has_database_privilege(r.oid, current_database(), 'CREATE'))
              or exists (select 1 from reachable r
                         where has_database_privilege(r.oid, current_database(), 'TEMPORARY'))
              or exists (select 1 from reachable r cross join user_schemas s
                         where has_schema_privilege(r.oid, s.oid, 'CREATE'))
            then 'can create objects' end,
       case when exists (select 1 from pg_class c join user_schemas s on s.oid = c.relnamespace,
                         lateral aclexplode(c.relacl) a
                         where a.grantee = (select oid from pg_roles where rolname = session_user))
              or exists (select 1 from pg_attribute att join pg_class c on c.oid = att.attrelid
                         join user_schemas s on s.oid = c.relnamespace,
                         lateral aclexplode(att.attacl) a
                         where a.grantee = (select oid from pg_roles where rolname = session_user))
              or exists (select 1 from pg_proc p join user_schemas s on s.oid = p.pronamespace,
                         lateral aclexplode(p.proacl) a
                         where a.grantee = (select oid from pg_roles where rolname = session_user))
              or exists (select 1 from user_schemas s join pg_namespace n on n.oid = s.oid,
                         lateral aclexplode(n.nspacl) a
                         where a.grantee = (select oid from pg_roles where rolname = session_user))
            then 'has direct privileges' end,
       case when exists (select 1 from pg_class c join user_schemas s on s.oid = c.relnamespace,
                         lateral aclexplode(c.relacl) a
                         where a.grantee = 0)
              or exists (select 1 from pg_attribute att join pg_class c on c.oid = att.attrelid
                         join user_schemas s on s.oid = c.relnamespace,
                         lateral aclexplode(att.attacl) a
                         where a.grantee = 0)
              or exists (select 1 from pg_proc p join user_schemas s on s.oid = p.pronamespace
                         left join pg_depend d on d.objid = p.oid and d.classid = 'pg_proc'::regclass and d.deptype = 'e'
                         where d.objid is null
                           and p.proname <> 'uuid_generate_v7'
                           and (p.proacl is null
                                or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0)))
            then 'protected objects grant PUBLIC privileges' end,
       case when exists (select 1 from pg_db_role_setting rs, unnest(rs.setconfig) cfg
                         where rs.setdatabase in (0, (select oid from pg_database
                                                      where datname = current_database()))
                           and (rs.setrole = 0 or rs.setrole in (select oid from reachable))
                           and cfg like 'app.%')
              or exists (select 1 from unnest($2::text[]) n
                         where coalesce(current_setting(n, true), '') <> '')
            then 'app.* has a session default' end,
       case when not pg_has_role(session_user, $1, 'USAGE') then 'not a member of ' || $1 end
     ], null) as problems`,
    [group, CONTEXT_SETTINGS],
  );
  const [r] = rows;
  if (r.problems.length > 0) {
    throw new UnsafeDatabaseRoleError(
      `database role ${r.role} is not safe for the application: ${r.problems.join(", ")}`,
    );
  }
}

export type TenantContext = {
  tenantId: string;
  // `*` = every current and future branch (Level 2 roles, IAM-9).
  allowedBranchIds: readonly string[] | "*";
  activeBranchId?: string;
  staffId?: string;
  roles: readonly string[];
  // HYG-026: the authenticated auth session this transaction acts for, as the opaque binding the auth factory's
  // checkSession minted for this request (requestContext puts it here). Kept in this process's AsyncLocalStorage for
  // the step-up verifier only; never sent to the database, so no policy or grant reads it.
  session?: SessionBinding;
};

// HYG-026: opaque; only the auth factory mints one (a session id string or a hand-built object never binds).
declare const sessionBinding: unique symbol;
export type SessionBinding = { readonly [sessionBinding]: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE = /^[a-z][a-z_]*$/;

function assertUuid(name: string, value: string | undefined): void {
  if (value !== undefined && !UUID.test(value)) throw new TypeError(`${name} is not a UUID`);
}

// HYG-026: the session binding the current withTenantContext call was given (undefined outside one, or when the
// context carried none). The step-up verifier resolves it through the auth factory's registry, not from its caller.
export function boundSession(): SessionBinding | undefined {
  return active.getStore()?.session;
}

// PostgreSQL stopped this transaction because of another one (deadlock victim, serialization failure). Nothing of it is stored, so the same
// work may run again; the person who pressed the button does not have to.
export const collided = (error: unknown) => ["40P01", "40001"].includes(String((error as { code?: unknown } | null)?.code));
const TRIES = 3;

/** A row refused by a check, a unique key or a wrong value (SQLSTATE class 22 and 23): PostgreSQL puts the whole row into `detail`, and values into
 *  `where` and, for class 22, into the message. Whoever logs that error would write a patient's name and birth date into the log. Code, table,
 *  column and constraint stay. Our own refusals (P0001, "ERR_…: reason") are left as they are. */
export function withoutRow(error: unknown): void {
  const e = error as { code?: unknown; message?: string; stack?: string; detail?: string; where?: string; internalQuery?: string } | null;
  if (typeof e?.code !== "string" || !/^2[23][0-9A-Z]{3}$/.test(e.code)) return;
  e.detail = e.where = e.internalQuery = undefined;
  if (!e.code.startsWith("22") || !e.message?.includes('"')) return;
  const said = e.message;
  e.message = said.replace(/"[^]*"/, '"…"');
  e.stack = e.stack?.replace(said, () => e.message!);
}

/** The client inside withTenantContext. */
export type Db = pg.PoolClient;

// Runs fn in one transaction on a client checked out from the pool for this call only,
// (after a collision fn runs again in a new transaction, at most TRIES times: what it does outside the database must bear that)
// (fn must not schedule work that outlives it: timers started inside fn inherit the
// nesting guard and their own withTenantContext calls are refused),
// with the TEN-2 settings bound transaction-locally (set_config(..., true)). Nesting is
// refused: a nested call would run in a second transaction with its own context. A
// client whose rollback failed is destroyed instead of returned to the pool.
// `oneSnapshot`: every statement of fn sees the database as it was at the first one (REPEATABLE READ). For a page that puts figures of several
// readers side by side: a payment that lands meanwhile is in all of them or in none, and nobody waits for a lock. For reading only: a write that
// meets another one there is a serialization failure (run again as any collision).
export async function withTenantContext<T>(
  pool: pg.Pool,
  ctx: TenantContext,
  fn: (client: pg.PoolClient) => Promise<T>,
  o: { oneSnapshot?: boolean } = {},
): Promise<T> {
  const over = track(ctx.session);
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        return await once(pool, ctx, fn, o.oneSnapshot);
      } catch (error) {
        if (attempt >= TRIES || !collided(error)) throw error;
        console.warn("database: transaction collided, running it again", { code: (error as { code?: string }).code, attempt });
        await new Promise((again) => setTimeout(again, attempt * 40 + Math.random() * 80)); // not in step with the other one
      }
    }
  } finally {
    over();
  }
}

async function once<T>(pool: pg.Pool, ctx: TenantContext, fn: (client: pg.PoolClient) => Promise<T>, oneSnapshot = false): Promise<T> {
  if (active.getStore()) throw new Error("withTenantContext cannot be nested");
  assertUuid("tenantId", ctx.tenantId);
  assertUuid("activeBranchId", ctx.activeBranchId);
  assertUuid("staffId", ctx.staffId);
  if (ctx.allowedBranchIds !== "*") {
    for (const id of ctx.allowedBranchIds) assertUuid("allowedBranchIds", id);
  }
  for (const role of ctx.roles) {
    if (!ROLE.test(role)) throw new TypeError("roles must match /^[a-z][a-z_]*$/");
  }

  const { client, leave } = await take(pool, ctx.tenantId).catch((error) => { throw busy(pool, ctx.session, error); });
  let broken: Error | undefined;
  // A checked-out client has no pool idle listener: without this, a backend that dies
  // while held emits an unhandled 'error' and crashes the process.
  const onError = (error: Error) => {
    broken ??= error;
  };
  client.on("error", onError);
  try {
    try {
      await client.query(oneSnapshot ? "begin isolation level repeatable read" : "begin");
      await client.query(
        `select set_config('app.tenant_id', $1, true),
                set_config('app.allowed_branch_ids', $2, true),
                set_config('app.active_branch_id', $3, true),
                set_config('app.staff_id', $4, true),
                set_config('app.roles', $5, true)`,
        [
          ctx.tenantId,
          ctx.allowedBranchIds === "*" ? "*" : ctx.allowedBranchIds.join(","),
          ctx.activeBranchId ?? "",
          ctx.staffId ?? "",
          ctx.roles.join(","),
        ],
      );
      const result = await active.run({ session: ctx.session, tenantId: ctx.tenantId }, () => fn(client));
      if (ctx.session) noteCommit(ctx.session); // before the answer: a commit whose answer got lost may be stored
      // A statement that failed inside fn and was caught there leaves the transaction aborted: PostgreSQL answers this commit with ROLLBACK, not
      // with an error, and nothing is stored. The person must not hear "tersimpan" (a context without a
      // session is a job or a test that reads the refusal inside fn and returns its code).
      const end = await client.query("commit");
      if (end?.command === "ROLLBACK" && ctx.session) throw new Error("the transaction was already aborted; nothing is stored");
      // A session-level SET inside fn would outlive the transaction; clear it so the
      // pooled connection fails closed again. If the backend dies between commit and
      // this reset, the data is committed: the caller gets its answer and only the
      // client is destroyed.
      await client
        .query(
          `select set_config(n, '', false) from unnest($1::text[]) n
           where coalesce(current_setting(n, true), '') <> ''`,
          [CONTEXT_SETTINGS],
        )
        .catch((resetError: Error) => {
          broken = resetError;
        });
      return result;
    } catch (error) {
      await client.query("rollback").catch((rollbackError: Error) => {
        broken = rollbackError;
      });
      if (typeof error === "object" && error !== null) failedIn.set(error, ctx.tenantId);
      withoutRow(error); // a pool that was not opened by openAppPool
      throw error;
    }
  } finally {
    client.removeListener("error", onError);
    client.release(broken);
    leave();
  }
}

// Nobody gave a connection in time. pg-pool's own error for that has no code; only a pool with a share (the app's) says it in ours. "Nothing is
// stored" is true only while the same request has committed nothing and no other transaction of it is under way; one that only read counts as well,
// which errs on the careful side.
function busy(pool: pg.Pool, session: SessionBinding | undefined, error: unknown): unknown {
  const late = hasShare(pool) && (error as Error | null)?.message === "timeout exceeded when trying to connect";
  const e = late ? new PoolBusyError() : error;
  if (e instanceof PoolBusyError) e.nothingSaved = session !== undefined && nothingStored(session);
  return e;
}
