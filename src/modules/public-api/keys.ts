// Access keys of the public API (0431, CLINIC-SITE.md 9.4). The secret is made here, handed to the clinic once and never stored: the database keeps its
// SHA-256 and the first characters. Clinic functions run in the bound transaction of the caller; the console's name their caller by the console session.
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { call, type ConsoleCall } from "../vendor/tenants/tenants";
import type { ApiKeyRow, KeyKind, Scope } from "./labels";

type Db = Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query">;
const one = async <T>(db: Db, sql: string, args: unknown[] = []) => (await db.query<{ r: T }>(sql, args)).rows[0].r;

export const KEY_PREFIX: Record<KeyKind, string> = { browser: "kmb_", server: "kms_" };
const SECRET = "[A-Za-z0-9_-]{43}";
export const KEY_RE: Record<KeyKind, RegExp> = { browser: new RegExp(`^kmb_${SECRET}$`), server: new RegExp(`^kms_${SECRET}$`) };
export const keySha = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

export type AccessView = { on: boolean; humanHosts: string[]; keys: ApiKeyRow[] };
export const accessView = (db: Db) => one<AccessView>(db, `select public.public_api_view() as r`);

export type NewKey = { kind: KeyKind; name: string; scopes: Scope[]; origins: string[]; until: string };
export const newSecret = (kind: KeyKind) => KEY_PREFIX[kind] + randomBytes(32).toString("base64url");
export const makeKey = (db: Db, k: NewKey, secret: string) =>
  one<string>(db, `select public.public_api_key_make($1, $2, $3, $4, $5::date, $6, $7) as r`, [k.kind, k.name, k.scopes, k.origins, k.until, keySha(secret), secret.slice(4, 12)]);
export const withdrawKey = (db: Db, id: string) => one<boolean>(db, `select public.public_api_key_withdraw($1) as r`, [id]);

export type ConsoleApiRow = {
  tenantId: string; clinic: string | null; on: boolean; decision: string | null; since: string | null; published: boolean;
  humanHosts: string[]; humanSlot: number | null; humanBy: string | null; humanAt: string | null;
  keys: Omit<ApiKeyRow, "createdAt" | "createdBy" | "byVendor" | "note">[];
};
export const consoleAccess = (db: pg.Pool, c: ConsoleCall) => call<{ rows: ConsoleApiRow[] }>(db, `select vendor_console_api_list($1, $2) as r`, [c.token, c.ip]);
export const consoleHuman = (db: pg.Pool, c: ConsoleCall, tenant: string | null, hosts: string[], slot: number | null, seen?: string | null) =>
  // seen: the humanAt the form was drawn with (null: nothing noted yet); a change by somebody else in the meantime is refused
  seen !== undefined ? call<object>(db, `select vendor_console_api_human_seen($1, $2, $3, $4, $5, $6) as r`, [c.token, c.ip, tenant, hosts, slot, seen], { tenant }) :
  call<object>(db, `select vendor_console_api_human($1, $2, $3, $4, $5) as r`, [c.token, c.ip, tenant, hosts, slot], { tenant });
export const consoleWithdraw = (db: pg.Pool, c: ConsoleCall, id: string | null, reason: string) =>
  call<object>(db, `select vendor_console_api_withdraw($1, $2, $3, $4) as r`, [c.token, c.ip, id, reason], { object: id });
