// IAM-15 account and factor recovery (migration 0181 for clinic staff; 0415 through KlinikMu, src/modules/vendor/recovery). The Owner issues a one-time link after a TOTP step-up and an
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

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const WORD = /^[a-z][a-z0-9_]*$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_VERSION_CONFLICT", "ERR_INVALID_INPUT", "ERR_RECOVERY_OWNER", "ERR_RECOVERY_SHARED_ACCOUNT"]);
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new CommandError(m[1] as ErrorCode, WORD.test(m[2]) ? m[2] : undefined);
    throw e;
  }
}

// In the Owner's withTenantContext transaction. The step-up proof is checked against that transaction's bound session first.
export async function issueRecovery(db: pg.ClientBase, proof: unknown, staffId: string, note: string, token: string, newEmail: string | null = null): Promise<string> {
  if (!(await verifyStepUp(db, proof))) throw new CommandError("ERR_STEP_UP_REQUIRED");
  return call(async () =>
    (await db.query<{ id: string }>(`select account_recovery_issue($1, $2, $3, $4, $5) as id`, [staffId, hashToken(token), note, RECOVERY_MINUTES, newEmail])).rows[0].id,
  );
}
export const newRecoveryToken = () => randomBytes(32).toString("base64url");

export async function cancelRecovery(db: pg.ClientBase, grantId: string): Promise<"cancelled" | "expired"> {
  return call(async () => (await db.query<{ s: "cancelled" | "expired" }>(`select account_recovery_cancel($1) as s`, [grantId])).rows[0].s);
}

// The open, unexpired grant of a staff member (Owner read under RLS), for the staff detail.
export type OpenRecovery = { id: string; issuedAt: Date; expiresAt: Date; newEmail: string | null };
export async function openRecovery(db: pg.ClientBase, staffId: string): Promise<OpenRecovery | null> {
  const { rows } = await db.query(
    `select id, issued_at, expires_at, new_email from account_recovery_grants
      where staff_id = $1 and state = 'open' and expires_at > clock_timestamp() order by issued_at desc limit 1`,
    [staffId],
  );
  return rows[0] ? { id: rows[0].id, issuedAt: rows[0].issued_at, expiresAt: rows[0].expires_at, newEmail: rows[0].new_email } : null;
}

// The used links that carry a new sign-in e-mail (Owner read under RLS), newest first (0665). A used link is not proof of the new address: the account
// itself changes in the sign-in transaction that commits after the link (recoverAccount, server.ts), and that last step can fail. So the words say what is known.
export type EmailChange = { from: string; to: string; at: Date; by: string };
export async function emailChanges(db: pg.ClientBase, staffId: string): Promise<EmailChange[]> {
  const { rows } = await db.query<{ old_email: string; new_email: string; closed_at: Date; by: string }>(
    `select g.old_email, g.new_email, g.closed_at, s.display_name as by
       from account_recovery_grants g
       join staff s on s.tenant_id = g.tenant_id and s.id = g.issued_by
      where g.staff_id = $1 and g.state = 'used' and g.new_email is not null
      order by g.closed_at desc, g.id desc`,
    [staffId],
  );
  return rows.map((r) => ({ from: r.old_email, to: r.new_email, at: r.closed_at, by: r.by }));
}

export const emailChangeText = (c: EmailChange, at: string) =>
  `Tautan untuk mengganti email masuk dari ${c.from} ke ${c.to} dipakai pada ${at}, dibuat oleh ${c.by}. Bila email barunya belum bisa dipakai masuk, buat tautan baru.`;

// 0415 Minta Bantuan KlinikMu: a person the Owner may not recover himself (another Owner, an account used elsewhere). Opens nothing: KlinikMu checks first.
export async function askHelp(db: pg.ClientBase, staffId: string, note: string): Promise<string> {
  return call(async () => (await db.query<{ id: string }>(`select account_recovery_help_ask($1, $2) as id`, [staffId, note])).rows[0].id);
}
export type HelpState = { byPlatform: boolean; state: "wanted" | "checked" | "open" | null; expiresAt: Date | null };
export async function helpState(db: pg.ClientBase, staffId: string): Promise<HelpState | null> {
  const { rows } = await db.query(`select * from account_recovery_help_state($1)`, [staffId]);
  return rows[0] ? { byPlatform: rows[0].by_platform, state: rows[0].state, expiresAt: rows[0].expires_at } : null;
}

// Outside a tenant context (the link page). A link comes from the clinic's Owner (0181) or from KlinikMu (0415): the clinic host asks for both, the vendor
// host only for its own. A link of the other host is unknown, like any unusable one.
const DOORS = {
  app: [
    { lookup: "account_recovery_lookup", use: "account_recovery_use", changeEmail: true },
    { lookup: "platform_recovery_lookup_app", use: "platform_recovery_use_app", changeEmail: false },
  ],
  vendor: [{ lookup: "platform_recovery_lookup_vendor", use: "platform_recovery_use_vendor", changeEmail: false }],
} as const;
export type RecoverySurface = keyof typeof DOORS;
export type RecoveryInfo = { accountId: string; displayName: string; clinic: string | null; email: string };

async function find(db: pg.Pool, token: string, surface: RecoverySurface) {
  if (!RECOVERY_TOKEN.test(token)) return null;
  for (const door of DOORS[surface]) {
    const { rows } = await db.query(`select * from ${door.lookup}($1)`, [hashToken(token)]);
    if (rows[0]) return { door, info: { accountId: rows[0].account_id, displayName: rows[0].display_name, clinic: rows[0].clinic, email: rows[0].email } as RecoveryInfo };
  }
  return null;
}
export async function lookupRecovery(db: pg.Pool, token: string, surface: RecoverySurface = "app"): Promise<RecoveryInfo | null> {
  return (await find(db, token, surface))?.info ?? null;
}

export type Recoverer = {
  recoverAccount(accountId: string, password: string, consume: () => Promise<boolean>, email?: string): Promise<"ok" | "gone" | { policy: string }>;
};
// The link is used: "gone" for any unusable link (unknown, used, cancelled, expired, no longer allowed): one neutral answer.
export async function recoverWithLink(app: pg.Pool, auth: Recoverer, token: string, password: string, surface: RecoverySurface = "app"): Promise<"ok" | "gone" | { policy: string }> {
  const found = await find(app, token, surface);
  if (!found) return "gone";
  const { door, info } = found;
  // Its own short transaction with bounded waits (staff_access of the tenant is taken inside), so the caller's open auth
  // transaction never waits on it unboundedly.
  return auth.recoverAccount(info.accountId, password, async () => {
    const c = await app.connect();
    try {
      await c.query("begin");
      await c.query(`set local lock_timeout = '5s'`);
      await c.query(`set local statement_timeout = '10s'`);
      const ok = (door.changeEmail
        ? await c.query<{ ok: boolean }>(`select ${door.use}($1, $2, $3) as ok`, [hashToken(token), info.accountId, info.email])
        : await c.query<{ ok: boolean }>(`select ${door.use}($1, $2) as ok`, [hashToken(token), info.accountId])
      ).rows[0].ok === true;
      await c.query("commit");
      return ok;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }, door.changeEmail ? info.email : undefined);
}
