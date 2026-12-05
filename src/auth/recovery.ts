// IAM-15 account and factor recovery for clinic staff (migration 0181). The Owner issues a one-time link after a TOTP step-up and an
// in-person identity check; the holder sets a new password with it, which removes the old authenticator and backup codes and ends
// every session (createAuth().recoverAccount). Only the token's SHA-256 hash is stored; the token is returned once, to be shown once.
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { CommandError, type ErrorCode } from "../lib/command";
import { verifyStepUp } from "./server";

export const RECOVERY_MINUTES = 30;
// 32 random bytes, base64url: 43 characters.
export const RECOVERY_TOKEN = /^[A-Za-z0-9_-]{43}$/;
// HYG-AUDIT-69: the token travels in the fragment, which no server sees (src/auth/link-token.ts).
export const recoveryPath = (token: string) => `/masuk/pulihkan#${token}`;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const CODE = /^(ERR_[A-Z_]+):/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_VERSION_CONFLICT", "ERR_INVALID_INPUT", "ERR_RECOVERY_OWNER", "ERR_RECOVERY_SHARED_ACCOUNT"]);
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new CommandError(m[1] as ErrorCode);
    throw e;
  }
}

// In the Owner's withTenantContext transaction. The step-up proof is checked against that transaction's bound session first.
export async function issueRecovery(db: pg.ClientBase, proof: unknown, staffId: string, note: string, token: string): Promise<string> {
  if (!(await verifyStepUp(db, proof))) throw new CommandError("ERR_STEP_UP_REQUIRED");
  return call(async () =>
    (await db.query<{ id: string }>(`select account_recovery_issue($1, $2, $3, $4) as id`, [staffId, hashToken(token), note, RECOVERY_MINUTES])).rows[0].id,
  );
}
export const newRecoveryToken = () => randomBytes(32).toString("base64url");

export async function cancelRecovery(db: pg.ClientBase, grantId: string): Promise<"cancelled" | "expired"> {
  return call(async () => (await db.query<{ s: "cancelled" | "expired" }>(`select account_recovery_cancel($1) as s`, [grantId])).rows[0].s);
}

// The open, unexpired grant of a staff member (Owner read under RLS), for the staff detail.
export type OpenRecovery = { id: string; issuedAt: Date; expiresAt: Date };
export async function openRecovery(db: pg.ClientBase, staffId: string): Promise<OpenRecovery | null> {
  const { rows } = await db.query(
    `select id, issued_at, expires_at from account_recovery_grants
      where staff_id = $1 and state = 'open' and expires_at > clock_timestamp() order by issued_at desc limit 1`,
    [staffId],
  );
  return rows[0] ? { id: rows[0].id, issuedAt: rows[0].issued_at, expiresAt: rows[0].expires_at } : null;
}

// Outside a tenant context (the link page).
export type RecoveryInfo = { accountId: string; displayName: string; clinic: string; email: string };
export async function lookupRecovery(app: pg.Pool, token: string): Promise<RecoveryInfo | null> {
  if (!RECOVERY_TOKEN.test(token)) return null;
  const { rows } = await app.query(`select * from account_recovery_lookup($1)`, [hashToken(token)]);
  return rows[0] ? { accountId: rows[0].account_id, displayName: rows[0].display_name, clinic: rows[0].clinic, email: rows[0].email } : null;
}

export type Recoverer = {
  recoverAccount(accountId: string, password: string, consume: () => Promise<boolean>): Promise<"ok" | "gone" | { policy: string }>;
};
// The link is used: "gone" for any unusable link (unknown, used, cancelled, expired, no longer allowed): one neutral answer.
export async function recoverWithLink(app: pg.Pool, auth: Recoverer, token: string, password: string): Promise<"ok" | "gone" | { policy: string }> {
  const info = await lookupRecovery(app, token);
  if (!info) return "gone";
  // Its own short transaction with bounded waits (staff_access of the tenant is taken inside), so the caller's open auth
  // transaction never waits on it unboundedly.
  return auth.recoverAccount(info.accountId, password, async () => {
    const c = await app.connect();
    try {
      await c.query("begin");
      await c.query(`set local lock_timeout = '5s'`);
      await c.query(`set local statement_timeout = '10s'`);
      const ok = (await c.query<{ ok: boolean }>(`select account_recovery_use($1, $2) as ok`, [hashToken(token), info.accountId])).rows[0].ok === true;
      await c.query("commit");
      return ok;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  });
}
