// W21 IAM-15 account and factor recovery (migration 0181, src/auth/recovery.ts, createAuth().recoverAccount). Real PostgreSQL, real
// Better Auth: the Owner issues a one-time link (step-up, identity note), the holder sets a new password with it, the old authenticator
// and backup codes are gone, every session has ended, and the next sign-in must enrol a new authenticator. Refusals: reuse, expiry,
// cancel, self, Owner target, an account used outside the clinic, non-Owner roles, another tenant. The token is never stored in clear.
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rowTitle } from "../../src/app/(app)/audit/labels";
import { cancelRecovery, emailChanges, emailChangeText, issueRecovery, lookupRecovery, newRecoveryToken, openRecovery, recoverWithLink } from "../../src/auth/recovery";
import { createAuth, type Auth } from "../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../src/modules/org/identity";
import { endMembership } from "../../src/modules/org/access/access";
import { acceptInvite, inviteBack } from "../../src/modules/org/staff/staff";
import { recoveryNotice } from "../../src/app/(auth)/masuk/dipulihkan/notice";
import { ack } from "../../src/modules/notifications/notifications";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";
import { BASE_URL, Client, PASSPHRASE, secretFromUri, totp } from "./helpers";

const NEW_PASSPHRASE = "perahu layar menepi 2027";
const NOTE = "Bertemu langsung di cabang, KTP dicocokkan";
let h: Harness;
let authPool: pg.Pool;
let app: pg.Pool;
let owner: pg.Pool;
let auth: Auth;
let n = 0;

type T = { tenantId: string; branchId: string };
type P = { acc: string; staffId: string; email: string };

beforeAll(async () => {
  h = await createHarness();
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 6 }, AUTH_GROUP_ROLE);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  auth = createAuth({ pool: authPool, baseURL: BASE_URL, secret: randomBytes(32).toString("base64"), roles: roleSource(app), rateLimit: false, sleep: async () => {} });
});
afterAll(async () => {
  await owner?.end();
  await app?.end();
  await authPool?.end();
  await h?.close();
});

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Klinik Sintetis ${++n}`]);
  const branchId = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, branchId };
}

// A real account (credential) with a membership and roles; a branch role works at the tenant's branch.
async function person(t: T, roles: ("owner" | "admin_pusat" | "manager" | "doctor" | "fo_cashier")[]): Promise<P> {
  const email = `pulih${++n}@klinik-sintetis.test`;
  const user = await auth.createStaffAccount({ email, name: `Staf ${n}`, password: PASSPHRASE });
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: user.id, displayName: `Staf Pulih ${n}` });
  for (const role of roles) {
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!["owner", "admin_pusat"].includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
  }
  return { acc: user.id, staffId, email };
}

const as = async <R>(p: P, t: T, role: string, fn: (db: pg.ClientBase) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: t.tenantId, actingRole: role, ...(["owner", "admin_pusat"].includes(role) ? {} : { activeBranchId: t.branchId }) }), fn);
const refused = (x: Promise<unknown>) => x.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const refusedWhy = (x: Promise<unknown>) => x.then(() => "done", (e) => (e instanceof CommandError ? `${e.code}${e.reason ? `:${e.reason}` : ""}` : Promise.reject(e)));
const issue = (o: P, t: T, staffId: string, token = newRecoveryToken(), proof: unknown = stepUpForTests(), newEmail: string | null = null) =>
  as(o, t, "owner", (db) => issueRecovery(db, proof, staffId, NOTE, token, newEmail)).then((id) => ({ id, token }));
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const grant = async (id: string) => (await h.admin.query(`select * from account_recovery_grants where id = $1`, [id])).rows[0];
const audit = async (id: string) =>
  (await h.admin.query(`select reason_code, staff_id, acting_role, reason from audit_events where object_kind = 'account_recovery' and object_id = $1 order by seq`, [id])).rows;

// Sign in and enrol an authenticator: a live session, a two-factor row with backup codes.
async function enrolled(p: P): Promise<Client> {
  const c = new Client(auth);
  expect((await c.signIn(p.email)).status).toBe(200);
  const secret = secretFromUri(String((await c.post("/two-factor/enable", { password: PASSPHRASE })).json.totpURI));
  expect((await c.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
  return c;
}

describe("IAM-15 recovery link: issue and use", () => {
  it("resets the password, removes the old authenticator and backup codes, ends every session; the next sign-in must enrol", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const d = await person(t, ["doctor"]);
    const c = await enrolled(d);
    expect((await h.admin.query(`select count(*)::int as n from auth_session where user_id = $1`, [d.acc])).rows[0].n).toBeGreaterThan(0);
    const { id, token } = await issue(o, t, d.staffId);

    // The Owner sees the open grant (deadline about 30 minutes out); the link page shows who and which clinic.
    const open = await as(o, t, "owner", (db) => openRecovery(db, d.staffId));
    expect(open?.id).toBe(id);
    expect(Math.round((open!.expiresAt.getTime() - open!.issuedAt.getTime()) / 60_000)).toBe(30);
    expect(await lookupRecovery(app, token)).toMatchObject({ accountId: d.acc, email: d.email, clinic: expect.stringContaining("PT Klinik Sintetis") });

    expect(await recoverWithLink(app, auth, token, NEW_PASSPHRASE)).toBe("ok");
    expect((await h.admin.query(`select count(*)::int as n from auth_session where user_id = $1`, [d.acc])).rows[0].n).toBe(0);
    expect((await h.admin.query(`select count(*)::int as n from auth_two_factor where user_id = $1`, [d.acc])).rows[0].n).toBe(0);
    expect((await h.admin.query(`select two_factor_enabled from auth_user where id = $1`, [d.acc])).rows[0].two_factor_enabled).toBe(false);
    // The old device's session is gone.
    expect((await auth.checkSession(c.headers())).gate).toBe("anonymous");
    // Old password refused, new one accepted; a TOTP role is sent to enrolment.
    expect((await new Client(auth).signIn(d.email)).status).toBe(401);
    const again = new Client(auth);
    expect((await again.signIn(d.email, NEW_PASSPHRASE)).status).toBe(200);
    expect((await auth.checkSession(again.headers())).gate).toBe("enrol_totp");

    expect((await grant(id)).state).toBe("used");
    expect((await audit(id)).map((r) => r.reason_code)).toEqual(["account_recovery_issued", "account_recovery_used"]);
    const used = (await audit(id))[1];
    expect(used).toMatchObject({ staff_id: d.staffId, acting_role: "doctor", reason: null });
    // Notified: the holder and the Owner role, on issue and on use.
    const notes = (await h.admin.query(`select type, recipient_role, recipient_staff_id from notifications where subject_kind = 'account_recovery' and subject_id = $1 order by type, recipient_role nulls first`, [id])).rows;
    expect(notes).toEqual([
      { type: "account_recovery_issued", recipient_role: null, recipient_staff_id: d.staffId },
      { type: "account_recovery_issued", recipient_role: "owner", recipient_staff_id: null },
      { type: "account_recovery_used", recipient_role: null, recipient_staff_id: d.staffId },
      { type: "account_recovery_used", recipient_role: "owner", recipient_staff_id: null },
    ]);
  });

  it("a used link is refused with the neutral answer and changes nothing; two concurrent uses: exactly one wins", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const { token } = await issue(o, t, f.staffId);
    const outs = await Promise.all([recoverWithLink(app, auth, token, NEW_PASSPHRASE), recoverWithLink(app, auth, token, "jembatan merah putih 1945")]);
    expect(outs.filter((x) => x === "ok")).toHaveLength(1);
    expect(outs.filter((x) => x === "gone")).toHaveLength(1);
    const winner = outs[0] === "ok" ? NEW_PASSPHRASE : "jembatan merah putih 1945";
    expect((await new Client(auth).signIn(f.email, winner)).status).toBe(200);
    expect(await recoverWithLink(app, auth, token, "satu lagi kata sandi baru 2028")).toBe("gone");
    expect((await new Client(auth).signIn(f.email, winner)).status).toBe(200);
    expect(await lookupRecovery(app, token)).toBeNull();
  });

  it("review Major-1: no session made with the old credentials during the reset survives (a sign-in is refused; a raced insert is swept)", async () => {
    const t = await tenant();
    const f = await person(t, ["fo_cashier"]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    // consume is held open: the reset's transaction (credential row locked, old password still visible to others) waits here.
    const reset = auth.recoverAccount(f.acc, NEW_PASSPHRASE, async () => {
      held();
      await gate;
      return true;
    });
    await holding;
    // A sign-in with the old password in the window: the password still verifies, but no session is created.
    const old = new Client(auth);
    expect((await old.signIn(f.email)).status).not.toBe(200);
    expect((await h.admin.query(`select count(*)::int as n from auth_session where user_id = $1`, [f.acc])).rows[0].n).toBe(0);
    // A session row whose insert raced past the hook check (simulated straight in the table) commits during the window.
    await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface) values ($1, $2, now() + interval '1 hour', 'app')`, [f.acc, `raced-${randomBytes(16).toString("hex")}`]);
    release();
    expect(await reset).toBe("ok");
    expect((await h.admin.query(`select count(*)::int as n from auth_session where user_id = $1`, [f.acc])).rows[0].n).toBe(0);
    expect((await auth.checkSession(old.headers())).gate).toBe("anonymous");
    expect((await new Client(auth).signIn(f.email, NEW_PASSPHRASE)).status).toBe(200);
  });

  it("review Minor-3: the holder sees a one-time notice after the recovery; the Owner and another tenant do not", async () => {
    const t = await tenant();
    const other = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const x = await person(other, ["owner"]);
    expect(await as(f, t, "fo_cashier", (db) => recoveryNotice(db))).toBeNull();
    const { token } = await issue(o, t, f.staffId);
    expect(await as(f, t, "fo_cashier", (db) => recoveryNotice(db))).toBeNull(); // issued, not used yet
    expect(await recoverWithLink(app, auth, token, NEW_PASSPHRASE)).toBe("ok");
    const n = await as(f, t, "fo_cashier", (db) => recoveryNotice(db));
    expect(n?.at).toBeInstanceOf(Date);
    expect(await as(o, t, "owner", (db) => recoveryNotice(db))).toBeNull();
    expect(await as(x, other, "owner", (db) => recoveryNotice(db))).toBeNull();
    await as(f, t, "fo_cashier", (db) => ack(db, n!.id));
    expect(await as(f, t, "fo_cashier", (db) => recoveryNotice(db))).toBeNull();
  });

  it("a weak password is refused before anything changes; the link stays open", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const { id, token } = await issue(o, t, f.staffId);
    const out = await recoverWithLink(app, auth, token, "pendek");
    expect(typeof out === "object" && out.policy).toBeTruthy();
    expect((await grant(id)).state).toBe("open");
    expect((await new Client(auth).signIn(f.email)).status).toBe(200);
  });

  it("an expired link is unusable, recorded as expired (audited as the issuer), and no longer blocks a new one", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const token = newRecoveryToken();
    const id = (await h.admin.query(
      `insert into account_recovery_grants (tenant_id, staff_id, account_id, token_hash, identity_note, issued_by, issued_at, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() - interval '40 minutes', now() - interval '10 minutes') returning id`,
      [t.tenantId, f.staffId, f.acc, sha(token), NOTE, o.staffId],
    )).rows[0].id as string;
    expect(await lookupRecovery(app, token)).toBeNull();
    expect((await app.query(`select account_recovery_use($1, $2) as ok`, [sha(token), f.acc])).rows[0].ok).toBe(false);
    expect((await grant(id)).state).toBe("expired");
    expect(await audit(id)).toEqual([{ reason_code: "account_recovery_expired", staff_id: o.staffId, acting_role: "owner", reason: null }]);
    expect((await new Client(auth).signIn(f.email)).status).toBe(200);
    // A second open-but-expired grant is swept by the next issue.
    const t2 = newRecoveryToken();
    const id2 = (await h.admin.query(
      `insert into account_recovery_grants (tenant_id, staff_id, account_id, token_hash, identity_note, issued_by, issued_at, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() - interval '40 minutes', now() - interval '10 minutes') returning id`,
      [t.tenantId, f.staffId, f.acc, sha(t2), NOTE, o.staffId],
    )).rows[0].id as string;
    const next = await issue(o, t, f.staffId);
    expect((await grant(id2)).state).toBe("expired");
    expect((await grant(next.id)).state).toBe("open");
  });

  it("cancel closes the link (audited); the link is then refused; one open link per account", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const { id, token } = await issue(o, t, f.staffId);
    expect(await refused(issue(o, t, f.staffId))).toBe("ERR_VERSION_CONFLICT");
    expect(await as(o, t, "owner", (db) => cancelRecovery(db, id))).toBe("cancelled");
    expect(await refused(as(o, t, "owner", (db) => cancelRecovery(db, id)))).toBe("ERR_NOT_FOUND");
    expect(await recoverWithLink(app, auth, token, NEW_PASSPHRASE)).toBe("gone");
    expect((await grant(id)).state).toBe("cancelled");
    expect((await grant(id)).closed_by).toBe(o.staffId);
    expect((await audit(id)).map((r) => r.reason_code)).toEqual(["account_recovery_issued", "account_recovery_cancelled"]);
    expect((await new Client(auth).signIn(f.email)).status).toBe(200);
  });
});

describe("IAM-15 recovery: who may", () => {
  it("only the Owner issues; never for their own account or an Owner; the step-up is required", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const o2 = await person(t, ["owner"]);
    const ap = await person(t, ["admin_pusat"]);
    const m = await person(t, ["manager"]);
    const f = await person(t, ["fo_cashier"]);
    expect(await refused(issue(o, t, o.staffId))).toBe("ERR_FORBIDDEN");
    expect(await refused(issue(o, t, o2.staffId))).toBe("ERR_RECOVERY_OWNER");
    expect(await refused(as(ap, t, "admin_pusat", (db) => issueRecovery(db, stepUpForTests(), f.staffId, NOTE, newRecoveryToken())))).toBe("ERR_FORBIDDEN");
    expect(await refused(as(m, t, "manager", (db) => issueRecovery(db, stepUpForTests(), f.staffId, NOTE, newRecoveryToken())))).toBe("ERR_FORBIDDEN");
    expect(await refused(issue(o, t, f.staffId, newRecoveryToken(), null))).toBe("ERR_STEP_UP_REQUIRED");
    expect(await refused(issue(o, t, f.staffId, newRecoveryToken(), { verified: true }))).toBe("ERR_STEP_UP_REQUIRED");
    expect(await refused(as(o, t, "owner", (db) => issueRecovery(db, stepUpForTests(), f.staffId, "pendek", newRecoveryToken())))).toBe("ERR_INVALID_INPUT");
    // A non-Owner reads no grant (owner-only policy).
    await issue(o, t, f.staffId);
    expect(await as(ap, t, "admin_pusat", (db) => openRecovery(db, f.staffId))).toBeNull();
    expect((await h.admin.query(`select count(*)::int as n from account_recovery_grants where staff_id = $1`, [f.staffId])).rows[0].n).toBe(1);
  });

  it("an account used outside this clinic (another membership, a vendor identity) is refused, at issue and again at use", async () => {
    const t = await tenant();
    const other = await tenant();
    const o = await person(t, ["owner"]);
    const shared = await person(t, ["fo_cashier"]);
    await createMembership(owner, { tenantId: other.tenantId, accountId: shared.acc, displayName: "Staf Ganda" });
    expect(await refused(issue(o, t, shared.staffId))).toBe("ERR_RECOVERY_SHARED_ACCOUNT");
    const vendor = await person(t, ["fo_cashier"]);
    await h.admin.query(`insert into vendor_staff (account_id, display_name) values ($1, 'Vendor Ganda')`, [vendor.acc]);
    expect(await refused(issue(o, t, vendor.staffId))).toBe("ERR_RECOVERY_SHARED_ACCOUNT");
    // Joined another clinic after the link was issued: the use is refused and nothing changes.
    const later = await person(t, ["fo_cashier"]);
    const { id, token } = await issue(o, t, later.staffId);
    await createMembership(owner, { tenantId: other.tenantId, accountId: later.acc, displayName: "Staf Pindah" });
    expect(await recoverWithLink(app, auth, token, NEW_PASSPHRASE)).toBe("gone");
    expect((await grant(id)).state).toBe("open");
    expect((await new Client(auth).signIn(later.email)).status).toBe(200);
    // The grant names its account: another account cannot use it.
    expect((await app.query(`select account_recovery_use($1, $2) as ok`, [sha(token), o.acc])).rows[0].ok).toBe(false);
  });

  it("cross-tenant: A's Owner can neither issue for, cancel, nor read B's grants (not found)", async () => {
    const a = await tenant();
    const b = await tenant();
    const oa = await person(a, ["owner"]);
    const ob = await person(b, ["owner"]);
    const fb = await person(b, ["fo_cashier"]);
    expect(await refused(issue(oa, a, fb.staffId))).toBe("ERR_NOT_FOUND");
    const { id } = await issue(ob, b, fb.staffId);
    expect(await refused(as(oa, a, "owner", (db) => cancelRecovery(db, id)))).toBe("ERR_NOT_FOUND");
    expect(await as(oa, a, "owner", (db) => openRecovery(db, fb.staffId))).toBeNull();
    expect(await as(oa, a, "owner", async (db) => (await db.query(`select id from account_recovery_grants`)).rows)).toEqual([]);
    expect((await grant(id)).state).toBe("open");
  });

  it("lookup and use refuse a bound tenant context (the link runs before sign-in only)", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    await expect(as(o, t, "owner", (db) => db.query(`select * from account_recovery_lookup($1)`, [sha("x")]))).rejects.toMatchObject({ code: "42501" });
    await expect(as(o, t, "owner", (db) => db.query(`select account_recovery_use($1, $2)`, [sha("x"), o.acc]))).rejects.toMatchObject({ code: "42501" });
  });
});

describe("IAM-15 recovery: storage and boundaries", () => {
  it("stores only the token's hash; the token appears in no audit row, notification or idempotency record; the app cannot read the hash", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const { id, token } = await issue(o, t, f.staffId);
    const row = await grant(id);
    expect(row.token_hash).toBe(sha(token));
    const dump = (await h.admin.query(
      `select coalesce((select string_agg(e::text, '|') from audit_events e), '') || (select coalesce(string_agg(x::text, '|'), '') from notifications x)
              || (select coalesce(string_agg(i::text, '|'), '') from idempotency_records i) || (select string_agg(g::text, '|') from account_recovery_grants g) as s`,
    )).rows[0].s as string;
    expect(dump).not.toContain(token);
    await expect(as(o, t, "owner", (db) => db.query(`select token_hash from account_recovery_grants`))).rejects.toMatchObject({ code: "42501" });
    await expect(as(o, t, "owner", (db) => db.query(`select identity_note from account_recovery_grants`))).rejects.toMatchObject({ code: "42501" });
    // History is kept: no delete, no reopen, no rewrite.
    await expect(h.admin.query(`delete from account_recovery_grants where id = $1`, [id])).rejects.toThrow(/never deleted/);
    await expect(h.admin.query(`update account_recovery_grants set expires_at = expires_at + interval '1 minute' where id = $1`, [id])).rejects.toThrow(/only closes once/);
  });

  it("TEN-17: vendor and support roles get nothing on grants or recovery functions; support class is never", async () => {
    const { rows } = await h.admin.query<{ r: string; t: boolean; f: boolean }>(
      `select r, has_table_privilege(r, 'public.account_recovery_grants', 'SELECT') as t,
              has_function_privilege(r, 'public.account_recovery_issue(uuid,text,text,integer)', 'EXECUTE')
              or has_function_privilege(r, 'public.account_recovery_issue(uuid,text,text,integer,text)', 'EXECUTE')
              or has_function_privilege(r, 'public.account_recovery_use(text,uuid)', 'EXECUTE')
              or has_function_privilege(r, 'public.account_recovery_use(text,uuid,text)', 'EXECUTE')
              or has_function_privilege(r, 'public.account_recovery_lookup(text)', 'EXECUTE')
              or has_function_privilege(r, 'public.account_recovery_cancel(uuid)', 'EXECUTE') as f
         from unnest(array['clinic_vendor','clinic_operator','clinic_auth']) r where exists (select 1 from pg_roles where rolname = r)`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect({ r: r.r, t: r.t, f: r.f }).toEqual({ r: r.r, t: false, f: false });
    expect((await h.admin.query(`select support_class from support_object_kinds where table_name = 'public.account_recovery_grants'`)).rows).toEqual([{ support_class: "never" }]);
  });
});

describe("new sign-in e-mail", () => {
  const wibToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

  it("1. issue with new e-mail changes nothing until use; use switches e-mail, ends sessions, audits without e-mail, and finishes well under lock timeout", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const d = await person(t, ["doctor"]);
    const live = await enrolled(d);
    const nextEmail = `baru.${++n}@klinik-sintetis.test`;
    const { id, token } = await issue(o, t, d.staffId, newRecoveryToken(), stepUpForTests(), nextEmail);

    // Nothing changes yet: old address still signs in; openRecovery & lookup show the new address.
    expect((await new Client(auth).signIn(d.email)).status).toBe(200);
    expect(await as(o, t, "owner", (db) => openRecovery(db, d.staffId))).toMatchObject({ id, newEmail: nextEmail });
    expect(await lookupRecovery(app, token)).toMatchObject({ accountId: d.acc, email: nextEmail });

    const started = performance.now();
    expect(await recoverWithLink(app, auth, token, NEW_PASSPHRASE)).toBe("ok");
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(3_500); // fails if auth_user.email UPDATE ran before consume() and waited on the 5 s lock_timeout

    expect((await h.admin.query(`select count(*)::int as n from auth_session where user_id = $1`, [d.acc])).rows[0].n).toBe(0);
    expect((await auth.checkSession(live.headers())).gate).toBe("anonymous");
    expect((await new Client(auth).signIn(d.email, NEW_PASSPHRASE)).status).toBe(401);
    expect((await new Client(auth).signIn(d.email, PASSPHRASE)).status).toBe(401);
    const again = new Client(auth);
    expect((await again.signIn(nextEmail, NEW_PASSPHRASE)).status).toBe(200);
    expect((await auth.checkSession(again.headers())).gate).toBe("enrol_totp");

    const row = await grant(id);
    expect(row).toMatchObject({ state: "used", old_email: d.email, new_email: nextEmail });
    expect(await as(o, t, "owner", (db) => emailChanges(db, d.staffId))).toMatchObject([{ from: d.email, to: nextEmail }]);
    expect((await audit(id)).map((r) => r.reason_code)).toEqual(["account_recovery_issued", "account_recovery_used", "account_email_link_used"]);
    const auditDump = (await h.admin.query(`select string_agg(a::text, '|') as s from audit_events a where a.object_id = $1`, [id])).rows[0].s as string;
    expect(auditDump).not.toContain(d.email);
    expect(auditDump).not.toContain(nextEmail);
  });

  it("2. refused at issue: Admin Pusat, own account, Owner, shared account, same address, taken address (also capitals), invalid address, away staff", async () => {
    const t = await tenant();
    const other = await tenant();
    const o = await person(t, ["owner"]);
    const o2 = await person(t, ["owner"]);
    const ap = await person(t, ["admin_pusat"]);
    const f = await person(t, ["fo_cashier"]);
    const shared = await person(t, ["fo_cashier"]);
    await createMembership(owner, { tenantId: other.tenantId, accountId: shared.acc, displayName: "Staf Dua Klinik" });
    const away = await person(t, ["fo_cashier"]);
    await as(o, t, "owner", (db) => endMembership(db, away.staffId));
    await as(o, t, "owner", (db) => inviteBack(db, { staffId: away.staffId, roles: ["fo_cashier"], branchIds: [t.branchId], startOn: wibToday() }));

    expect(await refusedWhy(as(ap, t, "admin_pusat", (db) => issueRecovery(db, stepUpForTests(), f.staffId, NOTE, newRecoveryToken(), `ap.${++n}@klinik-sintetis.test`)))).toBe("ERR_FORBIDDEN");
    expect(await refusedWhy(issue(o, t, o.staffId, newRecoveryToken(), stepUpForTests(), `self.${++n}@klinik-sintetis.test`))).toBe("ERR_FORBIDDEN");
    expect(await refusedWhy(issue(o, t, o2.staffId, newRecoveryToken(), stepUpForTests(), `own.${++n}@klinik-sintetis.test`))).toBe("ERR_RECOVERY_OWNER");
    expect(await refusedWhy(issue(o, t, shared.staffId, newRecoveryToken(), stepUpForTests(), `shr.${++n}@klinik-sintetis.test`))).toBe("ERR_RECOVERY_SHARED_ACCOUNT");
    expect(await refusedWhy(issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), f.email))).toBe("ERR_INVALID_INPUT:same_email");
    expect(await refusedWhy(issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), o.email))).toBe("ERR_VERSION_CONFLICT:email_taken");
    expect(await refusedWhy(issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), o.email.toUpperCase()))).toBe("ERR_VERSION_CONFLICT:email_taken");
    expect(await refusedWhy(issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), "abc"))).toBe("ERR_INVALID_INPUT:new_email");
    expect(await refusedWhy(issue(o, t, away.staffId, newRecoveryToken(), stepUpForTests(), `away.${++n}@klinik-sintetis.test`))).toBe("ERR_FORBIDDEN:return_first");
  });

  it("2b. while a link is open, a taken address and a free one get the same answer; the open link stays", async () => {
    const t = await tenant();
    const elsewhere = await person(await tenant(), ["fo_cashier"]);
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const { id } = await issue(o, t, f.staffId);
    for (const email of [elsewhere.email, o.email, `bebas.${++n}@klinik-sintetis.test`, null]) {
      expect(await refusedWhy(issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), email)), String(email)).toBe("ERR_VERSION_CONFLICT");
    }
    expect((await grant(id)).state).toBe("open");
    // without an open link: one answer for an address of a colleague and of another clinic
    await as(o, t, "owner", (db) => cancelRecovery(db, id));
    for (const email of [elsewhere.email, o.email]) expect(await refusedWhy(issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), email))).toBe("ERR_VERSION_CONFLICT:email_taken");
  });

  it("3. address taken between issue and use: gone, old credentials still work, grant stays open", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const taken = `rebutan.${++n}@klinik-sintetis.test`;
    const { id, token } = await issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), taken);
    await auth.createStaffAccount({ email: taken, name: "Orang Lain", password: PASSPHRASE });

    expect(await recoverWithLink(app, auth, token, NEW_PASSPHRASE)).toBe("gone");
    expect((await new Client(auth).signIn(f.email, PASSPHRASE)).status).toBe(200);
    expect((await grant(id)).state).toBe("open");
  });

  it("4. former two-argument account_recovery_use refuses a grant with new_email (leaves open) and accepts an ordinary grant", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f1 = await person(t, ["fo_cashier"]);
    const f2 = await person(t, ["fo_cashier"]);
    const gEmail = await issue(o, t, f1.staffId, newRecoveryToken(), stepUpForTests(), `versi2.${++n}@klinik-sintetis.test`);
    const gPlain = await issue(o, t, f2.staffId);

    expect((await app.query(`select account_recovery_use($1, $2) as ok`, [sha(gEmail.token), f1.acc])).rows[0].ok).toBe(false);
    expect((await grant(gEmail.id)).state).toBe("open");
    expect((await app.query(`select account_recovery_use($1, $2) as ok`, [sha(gPlain.token), f2.acc])).rows[0].ok).toBe(true);
    expect((await grant(gPlain.id)).state).toBe("used");
  });

  it("5. two concurrent uses: exactly one wins and the address changes once", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const nextEmail = `serentak.${++n}@klinik-sintetis.test`;
    const { token } = await issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), nextEmail);
    const pw2 = "ombak tenang pantai 2029";
    const outs = await Promise.all([recoverWithLink(app, auth, token, NEW_PASSPHRASE), recoverWithLink(app, auth, token, pw2)]);
    expect(outs.filter((x) => x === "ok")).toHaveLength(1);
    expect(outs.filter((x) => x === "gone")).toHaveLength(1);
    const winner = outs[0] === "ok" ? NEW_PASSPHRASE : pw2;
    expect((await new Client(auth).signIn(nextEmail, winner)).status).toBe(200);
    expect((await new Client(auth).signIn(f.email, PASSPHRASE)).status).toBe(401);
    expect(await as(o, t, "owner", (db) => emailChanges(db, f.staffId))).toHaveLength(1);
  });

  it("6. password containing the new address is refused by the password policy and leaves the link open", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const nextEmail = `melati${++n}@klinik-sintetis.test`;
    const local = nextEmail.split("@")[0];
    const { id, token } = await issue(o, t, f.staffId, newRecoveryToken(), stepUpForTests(), nextEmail);
    const out = await recoverWithLink(app, auth, token, `rahasia ${local} aman 2027`);
    expect(typeof out === "object" && out.policy).toMatch(/email/i);
    expect((await grant(id)).state).toBe("open");
    expect((await new Client(auth).signIn(f.email, PASSPHRASE)).status).toBe(200);
  });

  it("7. at use every rule is checked again, and neither another clinic nor Admin Pusat reads the addresses", async () => {
    const t = await tenant();
    const o = await person(t, ["owner"]);
    const ap = await person(t, ["admin_pusat"]);
    const b = await tenant();
    const ob = await person(b, ["owner"]);
    const issuer = await person(t, ["owner"]);
    const f = await person(t, ["fo_cashier"]);
    const next = `ulang.${++n}@klinik-sintetis.test`;
    const { id, token } = await issue(issuer, t, f.staffId, newRecoveryToken(), stepUpForTests(), next);
    const use = async (account: string, email: string | null) => (await app.query(`select account_recovery_use($1, $2, $3) as ok`, [sha(token), account, email])).rows[0].ok;
    const read = (p: P, x: T, role: string) => as(p, x, role, async (db) => (await db.query(`select old_email, new_email from account_recovery_grants where id = $1`, [id])).rows);

    expect(await read(o, t, "owner")).toEqual([{ old_email: f.email, new_email: next }]);
    expect(await read(ap, t, "admin_pusat")).toEqual([]);
    expect(await read(ob, b, "owner")).toEqual([]);
    expect(await as(ob, b, "owner", (db) => emailChanges(db, f.staffId))).toEqual([]);
    expect(await refusedWhy(issue(ob, b, f.staffId, newRecoveryToken(), stepUpForTests(), `lintas.${++n}@klinik-sintetis.test`))).toBe("ERR_NOT_FOUND");

    for (const email of [f.email, `lain.${++n}@klinik-sintetis.test`, null]) expect(await use(f.acc, email), String(email)).toBe(false);
    expect(await use(o.acc, next)).toBe(false);
    // The address was changed by somebody else in between.
    await h.admin.query(`update auth_user set email = $2 where id = $1`, [f.acc, `sela.${++n}@klinik-sintetis.test`]);
    expect(await use(f.acc, next)).toBe(false);
    await h.admin.query(`update auth_user set email = $2 where id = $1`, [f.acc, f.email]);
    // The person left, and has an invitation to come back that is bound to the old address.
    await as(o, t, "owner", (db) => endMembership(db, f.staffId));
    expect(await use(f.acc, next)).toBe(false);
    const { token: back } = await as(o, t, "owner", (db) => inviteBack(db, { staffId: f.staffId, roles: ["fo_cashier"], branchIds: [t.branchId], startOn: wibToday() }));
    expect(await use(f.acc, next)).toBe(false);
    await acceptInvite(app, back, f.acc);
    // The Owner who made the link left.
    await h.admin.query(`update memberships set effective_to = clock_timestamp() where account_id = $1`, [issuer.acc]);
    expect(await use(f.acc, next)).toBe(false);
    expect((await grant(id)).state).toBe("open");
    // Nothing else stood in the way: with the Owner back the same link works.
    await h.admin.query(`update memberships set effective_to = null where account_id = $1`, [issuer.acc]);
    expect(await use(f.acc, next)).toBe(true);
    expect(await use(f.acc, next)).toBe(false);
    // Only the link was used here; the step after it, that changes the account, never came. The staff page and Log Audit say no more than that.
    expect((await h.admin.query(`select email from auth_user where id = $1`, [f.acc])).rows[0].email).toBe(f.email);
    const [change] = await as(o, t, "owner", (db) => emailChanges(db, f.staffId));
    expect(emailChangeText(change, "hari ini")).toMatch(new RegExp(`^Tautan untuk mengganti email masuk dari ${f.email} ke ${next} dipakai pada hari ini, `));
    const said = (await audit(id)).map((r) => rowTitle({ action: "settings_change", objectKind: "account_recovery", reasonCode: r.reason_code, actingRole: "owner" }));
    expect(said.at(-1)).toBe("Tautan ganti email masuk staf dipakai");
  });
});
