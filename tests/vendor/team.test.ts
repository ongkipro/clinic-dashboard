// HYG-003 / DEC-036 (UX-46, PR-57): Tim Vendor — a platform owner invites a vendor staff
// member with a one-time link; the person sets their own password; TOTP follows on sign-in.
// Only a platform owner lists, invites, cancels or changes state, with the 10-minute step-up;
// every refusal from a resolved account is logged; T-020 rules (not oneself, not the last
// platform owner, dual identity) still hold.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createAuth } from "../../src/auth/server";
import { createMembership } from "../../src/modules/org/identity";
import { hashToken } from "../../src/modules/org/staff/staff";
import { bootstrapVendor, createVendorStaff, updateVendorStaff, type VendorCaller } from "../../src/modules/vendor/staff/staff";
import {
  acceptMemberWithNewAccount, cancelMemberInvite, inviteMember, listTeam, lookupMemberInvite, renewMemberInvite, setMemberState,
} from "../../src/modules/vendor/team/team";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { PASSPHRASE } from "../auth/helpers";

let h: Harness;
let consoleDb: pg.Pool;
let authPool: pg.Pool;
let appPoolRole: pg.Pool;
let auth: ReturnType<typeof createAuth>;
let n = 0;
const IP = "203.0.113.10";
const caller = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });

async function account(totp = true, email = `tim${++n}@vendor-sintetis.test`): Promise<string> {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, $2) returning id`, [email, totp])).rows[0].id as string;
}
async function session(acc: string, mfaAgo = "0 minutes"): Promise<string> {
  const tok = `tok${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now() - $3::interval)`, [acc, tok, mfaAgo]);
  return tok;
}
// Until some backend is blocked on an advisory lock (the second transaction is really waiting).
async function waitForLockWaiter() {
  for (let i = 0; i < 200; i++) {
    if ((await h.admin.query(`select 1 from pg_locks where locktype = 'advisory' and not granted limit 1`)).rowCount) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("no backend waited on the advisory lock");
}
const lastAction = async () => (await h.admin.query(`select action, outcome, reason_code from vendor_actions order by seq desc limit 1`)).rows[0];
const as = (token: string, ip = IP) => ({ token, ip });
const email = () => `baru${++n}@vendor-sintetis.test`;

let PO: string; let PO2: string; let FIN: string;
let poTok: string; let po2Tok: string; let finTok: string;
let op: pg.Pool;

beforeAll(async () => {
  h = await createHarness();
  // DEC-042 (0146): enforcement is off by default; these cases exercise the allowlist, so switch it on.
  await h.admin.query(`update vendor_console_settings set ip_enforced = true where id = 1`);
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 }, VENDOR_GROUP_ROLE);
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 3 }, AUTH_GROUP_ROLE);
  appPoolRole = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 1 });
  auth = createAuth({ pool: authPool, baseURL: "https://vendor.test", surface: "vendor", allowAddress: async () => true, secret: randomBytes(32).toString("base64"), roles: async () => [], rateLimit: false, sleep: async () => {} });
  op = testPool({ connectionString: h.ownerUrl(), max: 1 });
  const c = await op.connect();
  try {
    PO = await account();
    await bootstrapVendor(c, PO, "Rani Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    PO2 = await account();
    FIN = await account();
    await createVendorStaff(c, caller(PO), PO2, "Bima Pemilik Platform", ["platform_owner"]);
    await createVendorStaff(c, caller(PO), FIN, "Keuangan Vendor", ["vendor_finance"]);
  } finally {
    c.release();
  }
  poTok = await session(PO); po2Tok = await session(PO2); finTok = await session(FIN);
});
afterAll(async () => {
  await op?.end();
  await appPoolRole?.end();
  await authPool?.end();
  await consoleDb?.end();
  await h?.close();
});

describe("Tim Vendor invitation (DEC-036)", () => {
  it("a platform owner invites; the link works once, for that email, creating vendor staff with exactly the invited roles", async () => {
    const e = email();
    const r = await inviteMember(consoleDb, as(poTok), e.toUpperCase(), "Sari Onboarding", ["onboarding", "support", "onboarding"]);
    expect(r.ok).toBe(true);
    const token = (r as { data: { token: string } }).data.token;
    expect((await h.admin.query(`select token_hash, roles, email from vendor_staff_invitations where email = $1`, [e])).rows[0]).toEqual({ token_hash: hashToken(token), roles: ["onboarding", "support"], email: e });
    expect(await lookupMemberInvite(consoleDb, token)).toEqual({ email: e, name: "Sari Onboarding", roles: ["onboarding", "support"], invitedBy: expect.any(String), expiresAt: expect.any(Date) });
    const a = await acceptMemberWithNewAccount(consoleDb, auth, token, PASSPHRASE);
    expect(a.ok).toBe(true);
    const staff = (await h.admin.query(`select s.state, array_agg(x.role order by x.role) roles, u.two_factor_enabled from vendor_staff s join auth_user u on u.id = s.account_id
                                          join vendor_staff_roles x on x.staff_id = s.id where u.email = $1 group by 1, 3`, [e])).rows;
    expect(staff).toEqual([{ state: "active", roles: ["onboarding", "support"], two_factor_enabled: false }]);
    expect((await h.admin.query(`select state from vendor_staff_invitations where email = $1`, [e])).rows[0].state).toBe("accepted");
    // Once only.
    expect(await lookupMemberInvite(consoleDb, token)).toBeNull();
    expect(await acceptMemberWithNewAccount(consoleDb, auth, token, PASSPHRASE)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    // The replay is logged against the invitation (once per 10 minutes, no token or account).
    const invId = (await h.admin.query(`select id from vendor_staff_invitations where email = $1`, [e])).rows[0].id;
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_invite_accept", outcome: "denied", reason_code: "not_open" });
    await acceptMemberWithNewAccount(consoleDb, auth, token, PASSPHRASE);
    expect((await h.admin.query(`select count(*)::int n, count(account_id)::int a from vendor_actions where object_id = $1 and outcome = 'denied'`, [invId])).rows[0]).toEqual({ n: 1, a: 0 });
    // A direct accept of a cancelled link (the database function on its own) is refused and logged too.
    const ce = email();
    const ct = ((await inviteMember(consoleDb, as(poTok), ce, "Orang Batal", ["support"])) as { data: { token: string } }).data.token;
    const cid = (await h.admin.query(`select id from vendor_staff_invitations where email = $1`, [ce])).rows[0].id;
    await cancelMemberInvite(consoleDb, as(poTok), cid);
    const used = (await consoleDb.query(`select vendor_staff_invite_accept($1, $2) as r`, [hashToken(ct), await account(false, ce)])).rows[0].r;
    expect(used).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect((await h.admin.query(`select reason_code from vendor_actions where object_id = $1 and outcome = 'denied'`, [cid])).rows).toEqual([{ reason_code: "not_open" }]);
    // An unknown token logs nothing.
    const before = (await h.admin.query(`select count(*)::int n from vendor_actions`)).rows[0].n;
    expect(await acceptMemberWithNewAccount(consoleDb, auth, "x".repeat(43), PASSPHRASE)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect((await h.admin.query(`select count(*)::int n from vendor_actions`)).rows[0].n).toBe(before);
    // The new member shows in the list with TOTP not yet enrolled.
    const list = await listTeam(consoleDb, as(poTok));
    expect(list.ok && list.data.staff.find((s) => s.email === e)).toMatchObject({ totp: false, roles: ["onboarding", "support"], state: "active" });
    expect(JSON.stringify(list)).not.toContain(hashToken(token));
  });

  it("refused: another email, expired, cancelled, inviter no longer a platform owner, an existing vendor account, an unapproved clinic membership", async () => {
    // Another account's email.
    const e1 = email();
    const t1 = ((await inviteMember(consoleDb, as(poTok), e1, "Orang Satu", ["support"])) as { data: { token: string } }).data.token;
    const other = await account(false);
    expect((await consoleDb.query(`select vendor_staff_invite_accept($1, $2) as r`, [hashToken(t1), other])).rows[0].r).toMatchObject({ ok: false, reason: "email_mismatch" });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_invite_accept", outcome: "denied", reason_code: "email_mismatch" });
    // Expired.
    await h.admin.query(`alter table vendor_staff_invitations disable trigger vendor_staff_invitations_guard`);
    await h.admin.query(`update vendor_staff_invitations set expires_at = now() - interval '1 minute', invited_at = now() - interval '8 days' where email = $1`, [e1]);
    await h.admin.query(`alter table vendor_staff_invitations enable trigger vendor_staff_invitations_guard`);
    expect(await lookupMemberInvite(consoleDb, t1)).toBeNull();
    const invitee = await account(false, e1);
    expect((await consoleDb.query(`select vendor_staff_invite_accept($1, $2) as r`, [hashToken(t1), invitee])).rows[0].r).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    await h.admin.query(`delete from auth_user where id = $1`, [invitee]);
    expect(await acceptMemberWithNewAccount(consoleDb, auth, t1, PASSPHRASE)).toMatchObject({ ok: false });
    expect((await h.admin.query(`select count(*)::int n from auth_user where email = $1`, [e1])).rows[0].n).toBe(0);
    // Cancelled.
    const e2 = email();
    const r2 = await inviteMember(consoleDb, as(poTok), e2, "Orang Dua", ["support"]);
    const t2 = (r2 as { data: { token: string } }).data.token;
    const inv2 = (await h.admin.query(`select id from vendor_staff_invitations where email = $1`, [e2])).rows[0].id;
    expect(await cancelMemberInvite(consoleDb, as(po2Tok), inv2)).toMatchObject({ ok: true });
    expect(await cancelMemberInvite(consoleDb, as(po2Tok), inv2)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await acceptMemberWithNewAccount(consoleDb, auth, t2, PASSPHRASE)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_invite_accept", outcome: "denied", reason_code: "not_open" });
    // Inviter lost the platform owner role: the account created by the flow is removed again.
    const tmpPo = await account();
    const c = await op.connect();
    let tmpStaff: string;
    try {
      tmpStaff = await createVendorStaff(c, caller(PO), tmpPo, "Pemilik Sementara", ["platform_owner"]);
    } finally {
      c.release();
    }
    const e3 = email();
    const t3 = ((await inviteMember(consoleDb, as(await session(tmpPo)), e3, "Orang Tiga", ["support"])) as { data: { token: string } }).data.token;
    const c2 = await op.connect();
    try {
      await updateVendorStaff(c2, caller(PO), tmpStaff, ["support"], "active");
    } finally {
      c2.release();
    }
    expect(await acceptMemberWithNewAccount(consoleDb, auth, t3, PASSPHRASE)).toMatchObject({ ok: false, reason: "inviter_not_authorised" });
    expect((await h.admin.query(`select count(*)::int n from auth_user where email = $1`, [e3])).rows[0].n).toBe(0);
    // The invited email already has an account: refused through the link flow, logged.
    const e6 = email();
    const t6 = ((await inviteMember(consoleDb, as(poTok), e6, "Orang Enam", ["support"])) as { data: { token: string } }).data.token;
    await account(false, e6);
    await expect(acceptMemberWithNewAccount(consoleDb, auth, t6, PASSPHRASE)).rejects.toThrow(/account for this email exists/);
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_invite_accept", outcome: "denied", reason_code: "account_exists" });
    // Kirim Ulang: the old link is dead, the new one names the same person, who invites and until when; a second press finds nothing.
    const e7 = email();
    const old = ((await inviteMember(consoleDb, as(poTok), e7, "Orang Tujuh", ["support"])) as { data: { token: string } }).data.token;
    const openId = (await h.admin.query(`select id from vendor_staff_invitations where email = $1 and state = 'pending'`, [e7])).rows[0].id;
    expect(await renewMemberInvite(consoleDb, as(finTok), openId)).toMatchObject({ ok: false });
    const again = (await renewMemberInvite(consoleDb, as(poTok), openId)) as { ok: true; data: { token: string } };
    expect(await lookupMemberInvite(consoleDb, old)).toBeNull();
    expect(await lookupMemberInvite(consoleDb, again.data.token)).toMatchObject({ email: e7, name: "Orang Tujuh", roles: ["support"], invitedBy: expect.any(String), expiresAt: expect.any(Date) });
    expect(await renewMemberInvite(consoleDb, as(poTok), openId)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    // Already vendor staff / an unapproved clinic membership (IAM-10): direct accept with that account.
    const e4 = email();
    const t4 = ((await inviteMember(consoleDb, as(poTok), e4, "Orang Empat", ["support"])) as { data: { token: string } }).data.token;
    const clinicAcc = await account(false, e4);
    const tenant = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Sintetis', 'emkm')`, [tenant]);
    await createMembership(op, { tenantId: tenant, accountId: clinicAcc, displayName: "Orang Empat" });
    expect((await consoleDb.query(`select vendor_staff_invite_accept($1, $2) as r`, [hashToken(t4), clinicAcc])).rows[0].r).toMatchObject({ ok: false, reason: "dual_identity_not_approved" });
    const e5 = (await h.admin.query(`select email from auth_user where id = $1`, [FIN])).rows[0].email;
    expect(await inviteMember(consoleDb, as(poTok), e5, "Keuangan Lagi", ["support"])).toMatchObject({ ok: false, reason: "already_vendor_staff" });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_invite", outcome: "denied", reason_code: "already_vendor_staff" });
    expect(await inviteMember(consoleDb, as(poTok), e4, "Orang Empat", ["support"])).toMatchObject({ ok: false, reason: "invitation_open" });
  });

  it("only a platform owner with a fresh step-up, from the allowlist; invalid input refused; every refusal logged", async () => {
    expect(await inviteMember(consoleDb, as(finTok), email(), "Orang", ["support"])).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_invite", outcome: "denied", reason_code: "role_not_held" });
    expect(await listTeam(consoleDb, as(finTok))).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await inviteMember(consoleDb, as(await session(PO, "30 minutes")), email(), "Orang", ["support"])).toMatchObject({ ok: false, reason: "totp_not_verified" });
    expect(await inviteMember(consoleDb, as(poTok, "198.51.100.7"), email(), "Orang", ["support"])).toMatchObject({ ok: false, reason: "ip_not_allowed" });
    expect(await inviteMember(consoleDb, as("x".repeat(40)), email(), "Orang", ["support"])).toMatchObject({ ok: false, reason: "no_session" });
    for (const [e, name, roles] of [["bukan email", "Orang", ["support"]], [email(), "O", ["support"]], [email(), "Orang", []], [email(), "Orang", ["owner"]]] as [string, string, string[]][]) {
      expect(await inviteMember(consoleDb, as(poTok), e, name, roles), JSON.stringify([e, name, roles])).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    }
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_invite", outcome: "denied", reason_code: "invalid_input" });
    expect(await cancelMemberInvite(consoleDb, as(finTok), crypto.randomUUID())).toMatchObject({ ok: false, reason: "role_not_held" });
  });
});

describe("Nonaktifkan / Aktifkan Kembali", () => {
  it("platform owner only; keeps roles; never oneself; never the last platform owner; logged", async () => {
    const fin = (await h.admin.query(`select id from vendor_staff where account_id = $1`, [FIN])).rows[0].id;
    const me = (await h.admin.query(`select id from vendor_staff where account_id = $1`, [PO])).rows[0].id;
    expect(await setMemberState(consoleDb, as(poTok), fin, "suspended")).toMatchObject({ ok: true });
    expect((await h.admin.query(`select s.state, array_agg(x.role) roles from vendor_staff s join vendor_staff_roles x on x.staff_id = s.id where s.id = $1 group by 1`, [fin])).rows[0]).toEqual({ state: "suspended", roles: ["vendor_finance"] });
    expect(await listTeam(consoleDb, as(finTok))).toMatchObject({ ok: false, reason: "vendor_staff_inactive" });
    expect(await setMemberState(consoleDb, as(poTok), fin, "active")).toMatchObject({ ok: true });
    expect(await setMemberState(consoleDb, as(poTok), me, "suspended")).toMatchObject({ ok: false, reason: "self_change" });
    expect(await setMemberState(consoleDb, as(finTok), me, "suspended")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await setMemberState(consoleDb, as(poTok), fin, "exited")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_update", outcome: "denied", reason_code: "invalid_input" });
    expect(await setMemberState(consoleDb, as(await session(PO, "30 minutes")), fin, "suspended")).toMatchObject({ ok: false, reason: "totp_not_verified" });
  });
});

describe("state change never restores a revoked role (review round 1)", () => {
  it("a demotion committed while a state change waits on the staff lock is kept", async () => {
    const target = await account();
    const c = await op.connect();
    let staffId: string;
    try {
      staffId = await createVendorStaff(c, caller(PO), target, "Target Demosi", ["platform_owner"]);
    } finally {
      c.release();
    }
    // Connection A holds the vendor_staff lock and demotes the target; the console state
    // change (B) starts meanwhile and must read the roles only after A commits.
    const a = await op.connect();
    try {
      await a.query("begin");
      await a.query(`select pg_advisory_xact_lock(hashtextextended('vendor_staff', 0))`);
      const b = setMemberState(consoleDb, as(po2Tok), staffId, "suspended");
      await waitForLockWaiter();
      await a.query(`delete from vendor_staff_roles where staff_id = $1 and role = 'platform_owner'`, [staffId]);
      await a.query(`insert into vendor_staff_roles (staff_id, role) values ($1, 'support')`, [staffId]);
      await a.query("commit");
      expect(await b).toMatchObject({ ok: true });
    } finally {
      a.release();
    }
    expect((await h.admin.query(`select s.state, array_agg(x.role) roles from vendor_staff s join vendor_staff_roles x on x.staff_id = s.id where s.id = $1 group by 1`, [staffId])).rows[0]).toEqual({ state: "suspended", roles: ["support"] });
  });
});

describe("refusal log dedup under concurrency (review round 2)", () => {
  it("parallel refused uses of one closed link log exactly one refusal", async () => {
    const e = email();
    const t = ((await inviteMember(consoleDb, as(poTok), e, "Orang Paralel", ["support"])) as { data: { token: string } }).data.token;
    const id = (await h.admin.query(`select id from vendor_staff_invitations where email = $1`, [e])).rows[0].id;
    await cancelMemberInvite(consoleDb, as(poTok), id);
    const par = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 8 }, VENDOR_GROUP_ROLE);
    try {
      const acc = await account(false, e);
      await Promise.all([
        ...Array.from({ length: 6 }, () => par.query(`select vendor_staff_invite_refused($1, 'not_open')`, [hashToken(t)])),
        ...Array.from({ length: 2 }, () => par.query(`select vendor_staff_invite_accept($1, $2)`, [hashToken(t), acc])),
      ]);
    } finally {
      await par.end();
    }
    expect((await h.admin.query(`select count(*)::int n from vendor_actions where object_id = $1 and outcome = 'denied' and reason_code = 'not_open'`, [id])).rows[0].n).toBe(1);
  });

  it("a second refusal started while the first is uncommitted waits for it and logs nothing", async () => {
    const e = email();
    const t = ((await inviteMember(consoleDb, as(poTok), e, "Orang Antre", ["support"])) as { data: { token: string } }).data.token;
    const id = (await h.admin.query(`select id from vendor_staff_invitations where email = $1`, [e])).rows[0].id;
    await cancelMemberInvite(consoleDb, as(poTok), id);
    const a = await op.connect();
    try {
      // A: first refusal, not yet committed (holds the per-invitation lock with the row written).
      await a.query("begin");
      await a.query(`select vendor_staff_invite_refused($1, 'not_open')`, [hashToken(t)]);
      // B starts now; without the lock it would not see A's row and log a second one.
      const b = consoleDb.query(`select vendor_staff_invite_refused($1, 'not_open')`, [hashToken(t)]);
      await waitForLockWaiter();
      await a.query("commit");
      await b;
    } finally {
      a.release();
    }
    expect((await h.admin.query(`select count(*)::int n from vendor_actions where object_id = $1 and outcome = 'denied' and reason_code = 'not_open'`, [id])).rows[0].n).toBe(1);
  });
});

describe("history and privileges", () => {
  it("invitation history only moves forward; no table is readable by the console or the app", async () => {
    const e = email();
    await inviteMember(consoleDb, as(poTok), e, "Orang Riwayat", ["support"]);
    const id = (await h.admin.query(`select id from vendor_staff_invitations where email = $1`, [e])).rows[0].id;
    for (const q of [`update vendor_staff_invitations set roles = '{platform_owner}' where id = '${id}'`, `delete from vendor_staff_invitations where id = '${id}'`,
      `update vendor_staff_invitations set state = 'pending' where id = '${id}'`]) {
      await expect(h.admin.query(q), q).rejects.toMatchObject({ code: expect.stringMatching(/42501|23514/) });
    }
    await expect(consoleDb.query(`select 1 from vendor_staff_invitations limit 1`)).rejects.toMatchObject({ code: "42501" });
    await expect(appPoolRole.query(`select vendor_console_staff_list('a','b')`)).rejects.toMatchObject({ code: "42501" });
  });

  it("clinic_vendor executes exactly the console functions (session-token entry points) and the two invitation-link functions", async () => {
    const fns = (await h.admin.query(`select p.proname || '(' || oidvectortypes(p.proargtypes) || ')' f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                       where n.nspname = 'public' and has_function_privilege('clinic_vendor', p.oid, 'EXECUTE')
                                         and not has_function_privilege('public', p.oid, 'EXECUTE') order by 1`)).rows.map((r) => r.f);
    expect(fns).toEqual([
      "platform_recovery_lookup_vendor(text)",
      "platform_recovery_use_vendor(text, uuid)",
      // HYG-008b: the console logs an authority re-check refusal in its own transaction.
      "vendor_authority_refused(text, text, text, text, uuid, uuid, text)",
      // T-103 (Panel 2 2026-11-17, exact): the support note and the four billing console entry points.
      "vendor_billing_attempt_note(text, text, uuid, text, text)",
      // 0400: a platform owner confirms that a member still needs the access.
      "vendor_console_access_review(text, text, uuid, text[])",
      // T-129 + HYG-024 (0140): vendor console readers, rate-limited audit export, and legal template writer.
      "vendor_console_actions_export(text, text, uuid, timestamp with time zone, timestamp with time zone, text, text, uuid)", // role, result, person: 0609
      "vendor_console_actions_list(text, text, uuid, timestamp with time zone, timestamp with time zone, integer, boolean, text, text, uuid)",
      "vendor_console_api_human(text, text, uuid, text[], integer)", // 0431
      "vendor_console_api_human_seen(text, text, uuid, text[], integer, timestamp with time zone)",
      "vendor_console_api_list(text, text)",
      "vendor_console_api_withdraw(text, text, uuid, text)",
      "vendor_console_bill_paper(text, text, uuid, uuid)", // 0604: one bill as a paper
      "vendor_console_billing(text, text, uuid)",
      "vendor_console_billing_cancel(text, text, uuid)",
      "vendor_console_billing_decide(text, text, uuid, boolean, text)",
      "vendor_console_billing_issue(text, text, uuid)",
      "vendor_console_billing_request(text, text, uuid, text, jsonb, text)",
      // 0331 (DECIDED-q-vendor V2-V5): billing values, bank transfers, tax invoice numbers and PPh 23 slips.
      "vendor_console_billing_review_set(text, text, uuid, boolean, integer, text)", // 0660: close a review or open it again
      "vendor_console_billing_settings(text, text)",
      "vendor_console_checklist(text, text, uuid)",
      "vendor_console_checklist_set(text, text, uuid, uuid, text, text, text, uuid)",
      "vendor_console_checklist_set_seen(text, text, uuid, uuid, text, text, text, uuid, timestamp with time zone)",
      "vendor_console_clinic_contact_set(text, text, uuid, text, text, text, text, timestamp with time zone)",
      "vendor_console_clinic_name_cancel(text, text, uuid)", "vendor_console_clinic_name_change(text, text, uuid, text, text, text)", // 0554
      "vendor_console_clinic_name_decide(text, text, uuid, boolean, text)", "vendor_console_clinic_names(text, text, uuid)",
      "vendor_console_clinic_note_add(text, text, uuid, text, text)",
      "vendor_console_clinic_note_withdraw(text, text, uuid)",
      "vendor_console_closure_request(text, text, uuid, text, text, text, date)",
      "vendor_console_decision_cancel(text, text, uuid)",
      "vendor_console_decision_decide(text, text, uuid, boolean, text)",
      "vendor_console_decision_request(text, text, text, jsonb, text, text, date, date, text)",
      // HYG-AUDIT-94 (0185): Pengajuan Demo (platform_owner, onboarding): the list, one application, and its state change or note.
      "vendor_console_demo_application(text, text, uuid)",
      "vendor_console_demo_application_add(text, text, text, text, text, text, text, text, text, text, text, text, text, date, date, text)",
      "vendor_console_demo_application_clear(text, text, uuid, text)",
      "vendor_console_demo_application_follow(text, text, uuid, date, uuid, date, uuid)",
      "vendor_console_demo_application_join(text, text, uuid, uuid)",
      "vendor_console_demo_application_set(text, text, uuid, text, text, text)", "vendor_console_demo_application_told(text, text, uuid, text, text, text)",
      "vendor_console_demo_applications(text, text, text)", "vendor_console_demo_tenant_create(text, text, uuid, text, text, text, text, text, text, text)",
      // HYG-AUDIT-2 (0146): vendor-level evidence (A-19).
      "vendor_console_domain_list(text, text)",
      "vendor_console_domain_step(text, text, uuid, text, text, text)",
      "vendor_console_evidence_decide(text, text, text, text, text, text)",
      "vendor_console_evidence_submit(text, text, text, text, date)",
      "vendor_console_flag_set(text, text, uuid, text, boolean, text, text)", // 0429
      "vendor_console_flags(text, text)",
      // T-118 (Panel 2 pre-approved): the Kesehatan Platform reader (platform_owner, support; read-only).
      "vendor_console_health(text, text)",
      "vendor_console_home(text, text)",
      "vendor_console_integrations(text, text, uuid)",
      "vendor_console_ip_allowed(text)",
      // HYG-AUDIT-2 (0146): DEC-042 console IP enforcement switch (A-01).
      // HYG-AUDIT-50 (0166): Profil Vendor IP range editor.
      "vendor_console_ip_allowlist_set(text, text, text, text, boolean)",
      "vendor_console_ip_enforcement_set(text, text, boolean, text)",
      // HYG-AUDIT-2 (0146): tenant lifecycle maker-checker (G-04).
      "vendor_console_lifecycle_cancel(text, text, uuid)",
      "vendor_console_lifecycle_decide(text, text, uuid, boolean, text)",
      "vendor_console_lifecycle_list(text, text, uuid)",
      "vendor_console_lifecycle_request(text, text, uuid, text, text)",
      "vendor_console_me(text, text)",
      // 0399: Gangguan & Pengumuman.
      "vendor_console_notice(text, text, uuid)",
      "vendor_console_notice_incident(text, text, uuid, integer, boolean, timestamp with time zone, timestamp with time zone, text, text)",
      "vendor_console_notice_save(text, text, uuid, text, integer, text, text, text, text, uuid[], text[], timestamp with time zone, timestamp with time zone)",
      "vendor_console_notice_update(text, text, uuid, integer, text, text, timestamp with time zone)",
      "vendor_console_notices(text, text)",
      "vendor_console_onboarding_access(text, text, uuid, text)",
      "vendor_console_onboarding_facts(text, text, uuid)",
      // 0241: vendor_console_onboarding_invite is closed; the clinic invites its own staff (owner question 35; tests/vendor/onboarding.test.ts).
      "vendor_console_owner_invite(text, text, uuid, text, text)",
      "vendor_console_owner_invite_approve(text, text, uuid, text)",
      "vendor_console_owner_invite_cancel(text, text, uuid)",
      // 0644: vendor_console_owner_invite_copy (0613) is closed; the link is the approver's alone (DEC-033; tests/vendor/tenants.test.ts).
      "vendor_console_profile(text, text)",
      // HYG-AUDIT-2 (0146): Profil Vendor writers (G-28).
      "vendor_console_profile_save(text, text, jsonb, jsonb, text)",
      // 0415: Pemulihan Akses (two people; tests/auth/platform-recovery.test.ts).
      "vendor_console_recovery_ask(text, text, uuid, uuid, uuid, uuid, text, text, boolean, text)",
      "vendor_console_recovery_close(text, text, uuid, boolean)",
      "vendor_console_recovery_decide(text, text, uuid, boolean, text, text)",
      "vendor_console_recovery_list(text, text, uuid)",
      "vendor_console_residency_opinion_set(text, text, text, date, text, text, text)",
      "vendor_console_shell(text, text)",
      "vendor_console_site_design_list(text, text)", // 0429
      "vendor_console_site_design_step(text, text, uuid, text, text, integer, text, text)",
      "vendor_console_slip_decide(text, text, uuid, boolean, text)",
      "vendor_console_slip_file(text, text, uuid)",
      "vendor_console_staff_invite(text, text, text, text, text[], text)",
      "vendor_console_staff_invite_cancel(text, text, uuid)",
      "vendor_console_staff_list(text, text)",
      // HYG-AUDIT-50 (0166): Tim Vendor Ubah Peran.
      "vendor_console_staff_roles(text, text, uuid, text[], text[])",
      "vendor_console_staff_state(text, text, uuid, text)",
      "vendor_console_support_end(text, text, uuid)",
      "vendor_console_support_extend(text, text, uuid, text, integer)",
      "vendor_console_support_list(text, text, uuid)",
      "vendor_console_support_open(text, text, uuid, text, text[], integer)",
      "vendor_console_support_ticket(text, text, uuid, integer, bigint)",
      "vendor_console_tax_invoice_record(text, text, uuid, text, date)",
      "vendor_console_template_save(text, text, text, text, boolean)",
      "vendor_console_templates_list(text, text)",
      "vendor_console_tenant_advance(text, text, uuid, text, text)",
      "vendor_console_tenant_create(text, text, text, text, text, text, text, text, text)",
      "vendor_console_tenant_detail(text, text, uuid)",
      "vendor_console_tenants(text, text)",
      "vendor_console_transfer_decide(text, text, uuid, boolean, text)",
      "vendor_console_transfer_record(text, text, uuid, text, date, integer, text, text)",
      "vendor_console_waba_open(text, text, uuid, text, text, text)",
      "vendor_console_waba_save(text, text, uuid, text, text, jsonb)",
      "vendor_console_waba_view(text, text, uuid)",
      // HYG-AUDIT-62 round 3 (0176, SEC-16): the console account's own password change, logged only with a fresh replacement
      // session and a fresh password update, once per session (tests/vendor/password-audit.test.ts).
      "vendor_password_changed_log(text, text)",
      "vendor_staff_invitation_card(text)", // 0421: who invites and until when, open link only
      "vendor_staff_invite_accept(text, uuid)",
      "vendor_staff_invite_lookup(text)",
      "vendor_staff_invite_refused(text, text)",
    ]);
  });
});
