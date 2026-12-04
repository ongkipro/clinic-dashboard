// HYG-AUDIT-50 wave 12 (0166): Tim Vendor "Ubah Peran" (vendor_console_staff_roles) and the Profil Vendor IP range editor
// (vendor_console_ip_allowlist_set + vendor_console_profile.allowlist). Platform owner only with the 10-minute step-up; never self;
// one active platform owner remains; every outcome logged; a range is a valid CIDR no wider than /16 (IPv4); removing the range that
// alone holds the caller's address is refused. TEN-17: neither entry point is reachable from clinic_app, and the console role reads
// no tenant table. Synthetic data only (MIG-2).
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { readVendorProfile, setIpAllowlistRange } from "../../src/modules/vendor/console/console";
import { bootstrapVendor, createVendorStaff, type VendorCaller } from "../../src/modules/vendor/staff/staff";
import { listTeam, setMemberRoles } from "../../src/modules/vendor/team/team";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness;
let consoleDb: pg.Pool;
let appPoolRole: pg.Pool;
let op: pg.Pool;
let n = 0;
const IP = "203.0.113.10";
const caller = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });
async function account(): Promise<string> {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`w12-${++n}@vendor-sintetis.test`])).rows[0].id as string;
}
async function session(acc: string, mfaAgo = "0 minutes"): Promise<string> {
  const tok = `tok${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now() - $3::interval)`, [acc, tok, mfaAgo]);
  return tok;
}
const as = (token: string, ip = IP) => ({ token, ip });
const lastAction = async () => (await h.admin.query(`select action, outcome, reason_code from vendor_actions order by seq desc limit 1`)).rows[0];
const staffId = async (acc: string) => (await h.admin.query(`select id from vendor_staff where account_id = $1`, [acc])).rows[0].id as string;
const rolesOf = async (id: string) => (await h.admin.query(`select array_agg(role order by role) r from vendor_staff_roles where staff_id = $1`, [id])).rows[0].r as string[];
const ranges = async () => (await h.admin.query(`select cidr from vendor_ip_allowlist order by cidr`)).rows.map((r) => r.cidr as string);

let PO: string; let PO2: string; let FIN: string;
let poTok: string; let po2Tok: string; let finTok: string;

beforeAll(async () => {
  h = await createHarness();
  await h.admin.query(`update vendor_console_settings set ip_enforced = true where id = 1`);
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 }, VENDOR_GROUP_ROLE);
  appPoolRole = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 1 });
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
  await consoleDb?.end();
  await h?.close();
});

describe("Tim Vendor Ubah Peran (HYG-AUDIT-50)", () => {
  // The editor sends the roles it showed; by default the member's current roles (a fresh page).
  const set = async (tok: string, id: string, roles: string[], expected?: string[]) =>
    setMemberRoles(consoleDb, as(tok), id, roles, expected ?? ((await rolesOf(id)) ?? []));

  it("a platform owner sets another member's full role list; each role added or removed is logged; a retry is a logged no-op", async () => {
    const fin = await staffId(FIN);
    expect(await set(poTok, fin, ["vendor_finance", "support"], ["vendor_finance"])).toMatchObject({ ok: true });
    expect(await rolesOf(fin)).toEqual(["support", "vendor_finance"]);
    const log = (await h.admin.query(`select action, outcome, reason_code from vendor_actions where object_id = $1 and outcome = 'success' order by seq`, [fin])).rows;
    expect(log.slice(-2)).toEqual([
      { action: "vendor_staff_role", outcome: "success", reason_code: "role_added_support" },
      { action: "vendor_staff_update", outcome: "success", reason_code: "roles_changed" },
    ]);
    // Round 2 (REVIEW-W12 m2): the retry of the same request now finds the page's view stale; the same list from a fresh view is a
    // no-op logged `unchanged`, never another `roles_changed`
    expect(await set(poTok, fin, ["vendor_finance", "support"], ["vendor_finance"])).toMatchObject({ ok: false, code: "ERR_VERSION_CONFLICT", reason: "stale_roles" });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_update", outcome: "denied", reason_code: "stale_roles" });
    expect(await set(poTok, fin, ["support", "vendor_finance", "support"])).toMatchObject({ ok: true, data: { unchanged: true } });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_update", outcome: "success", reason_code: "unchanged" });
    expect((await h.admin.query(`select count(*)::int c from vendor_actions where object_id = $1 and reason_code in ('role_added_support', 'roles_changed')`, [fin])).rows[0].c).toBe(2);
    const team = await listTeam(consoleDb, as(poTok));
    expect(team.ok && team.data.staff.find((s) => s.id === fin)).toMatchObject({ state: "active", roles: ["support", "vendor_finance"] });
    expect(await set(poTok, fin, ["vendor_finance"])).toMatchObject({ ok: true });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_update", reason_code: "roles_changed" });
    expect(await rolesOf(fin)).toEqual(["vendor_finance"]);
  });

  it("two platform owners editing from the same page: the second is refused stale_roles and never re-adds what the first removed", async () => {
    const fin = await staffId(FIN);
    expect(await set(poTok, fin, ["vendor_finance", "support"])).toMatchObject({ ok: true });
    const seen = ["support", "vendor_finance"]; // both pages show this
    expect(await set(poTok, fin, ["vendor_finance"], seen)).toMatchObject({ ok: true }); // A removes support
    expect(await set(po2Tok, fin, ["support", "vendor_finance", "vendor_auditor"], seen)).toMatchObject({ ok: false, reason: "stale_roles" }); // B
    expect(await rolesOf(fin)).toEqual(["vendor_finance"]);
    // concurrently from one view: exactly one applies, the other is stale
    const both = await Promise.all([set(poTok, fin, ["vendor_finance", "support"], ["vendor_finance"]), set(po2Tok, fin, ["vendor_finance", "vendor_auditor"], ["vendor_finance"])]);
    expect(both.filter((r) => r.ok).length).toBe(1);
    expect(both.filter((r) => !r.ok && r.reason === "stale_roles").length).toBe(1);
    expect(await set(poTok, fin, ["vendor_finance"])).toMatchObject({ ok: true });
  });

  it("refusals: not a platform owner, oneself, an empty or unknown role, a stale step-up, an unknown member; all logged, nothing changed", async () => {
    const fin = await staffId(FIN);
    const po = await staffId(PO);
    expect(await set(finTok, fin, ["platform_owner"])).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await lastAction()).toMatchObject({ action: "vendor_staff_update", outcome: "denied", reason_code: "role_not_held" });
    expect(await set(poTok, po, ["support"])).toMatchObject({ ok: false, reason: "self_change" });
    expect(await set(poTok, fin, [])).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await set(poTok, fin, ["owner"])).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect(await set(await session(PO, "11 minutes"), fin, ["support"])).toMatchObject({ ok: false, reason: "totp_not_verified" });
    expect(await setMemberRoles(consoleDb, as(poTok), crypto.randomUUID(), ["support"], ["support"])).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await rolesOf(fin)).toEqual(["vendor_finance"]);
    expect(await rolesOf(po)).toEqual(["platform_owner"]);
  });

  // The last_platform_owner refusal is unreachable from the console (the caller is an active platform owner who never changes
  // itself); it stays in vendor_staff_update_checked as defence in depth. This covers moving another owner's role.
  it("another owner's platform_owner role moves; the demoted owner loses Tim Vendor at once", async () => {
    const po2 = await staffId(PO2);
    expect(await set(poTok, po2, ["support"])).toMatchObject({ ok: true });
    expect(await set(po2Tok, await staffId(PO), ["support"])).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await set(poTok, po2, ["platform_owner"])).toMatchObject({ ok: true });
    expect(await rolesOf(po2)).toEqual(["platform_owner"]);
  });
});

describe("Profil Vendor IP ranges (HYG-AUDIT-50)", () => {
  it("add: valid CIDR only, at most /16, no duplicate, label 2–80; the profile reader lists the ranges and marks the caller's", async () => {
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "198.51.100.0/24", "Kantor cabang", true)).toMatchObject({ ok: true, data: { cidr: "198.51.100.0/24" } });
    expect(await lastAction()).toMatchObject({ action: "vendor_ip_allowlist", outcome: "success", reason_code: "added" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "198.51.100.0/24", "Lagi", true)).toMatchObject({ ok: false, reason: "already_present" });
    for (const bad of ["198.51.100.7/24", "kantor", "198.51.100.0", "300.1.1.0/24", ""]) {
      expect(await setIpAllowlistRange(consoleDb, as(poTok), bad, "Salah", true), bad).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_cidr" });
    }
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "10.0.0.0/8", "Terlalu luas", true)).toMatchObject({ ok: false, reason: "range_too_wide" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "2001::/16", "Terlalu luas", true)).toMatchObject({ ok: false, reason: "range_too_wide" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "192.0.2.0/24", "x", true)).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await ranges()).toEqual(["198.51.100.0/24", "203.0.113.0/24"]);
    const p = await readVendorProfile(consoleDb, as(poTok));
    expect(p.ok && p.data.allowlist.map(({ cidr, label, mine }) => ({ cidr, label, mine }))).toEqual([
      { cidr: "203.0.113.0/24", label: "Kantor vendor", mine: true },
      { cidr: "198.51.100.0/24", label: "Kantor cabang", mine: false },
    ]);
  });

  it("remove: refused for the range that alone holds the caller's address; allowed once another range holds it; unknown is not found", async () => {
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "203.0.113.0/24", "", false)).toMatchObject({ ok: false, reason: "own_range" });
    expect(await lastAction()).toMatchObject({ action: "vendor_ip_allowlist", outcome: "denied", reason_code: "lockout" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "198.51.100.0/24", "", false)).toMatchObject({ ok: true });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "198.51.100.0/24", "", false)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "203.0.113.0/25", "Kantor vendor baru", true)).toMatchObject({ ok: true });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "203.0.113.0/24", "", false)).toMatchObject({ ok: true });
    expect(await lastAction()).toMatchObject({ action: "vendor_ip_allowlist", outcome: "success", reason_code: "removed" });
    expect(await ranges()).toEqual(["203.0.113.0/25"]);
    // the remaining one still alone holds the caller's address
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "203.0.113.0/25", "", false)).toMatchObject({ ok: false, reason: "own_range" });
  });

  it("refusals: another vendor role, a stale step-up, an address outside the enforced list; nothing changes", async () => {
    const before = await ranges();
    expect(await setIpAllowlistRange(consoleDb, as(finTok), "192.0.2.0/24", "Kantor lain", true)).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await setIpAllowlistRange(consoleDb, as(await session(PO, "11 minutes")), "192.0.2.0/24", "Kantor lain", true)).toMatchObject({ ok: false, reason: "totp_not_verified" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok, "192.0.2.9"), "192.0.2.0/24", "Kantor lain", true)).toMatchObject({ ok: false, reason: "ip_not_allowed" });
    expect(await ranges()).toEqual(before);
  });

  // Round 2 (REVIEW-W12 m3/m4)
  it("an IPv4-mapped IPv6 range is refused (it could never match); IPv6 ranges add, hold an IPv6 caller and are guarded the same way", async () => {
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "::ffff:203.0.113.0/120", "Kantor dipetakan", true)).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT", reason: "mapped_range" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "::ffff:0:0/96", "Semua IPv4", true)).toMatchObject({ ok: false, reason: "mapped_range" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "2001:db8:1::/48", "Kantor IPv6", true)).toMatchObject({ ok: true, data: { cidr: "2001:db8:1::/48" } });
    const V6 = "2001:db8:1::5";
    const p = await readVendorProfile(consoleDb, as(poTok, V6));
    expect(p.ok && p.data.allowlist.find((r) => r.cidr === "2001:db8:1::/48")?.mine).toBe(true);
    // the IPv6 caller cannot remove the only range holding it; an IPv4 caller can
    expect(await setIpAllowlistRange(consoleDb, as(poTok, V6), "2001:db8:1::/48", "", false)).toMatchObject({ ok: false, reason: "own_range" });
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "2001:db8:1::/48", "", false)).toMatchObject({ ok: true });
    // an IPv4-mapped caller is the IPv4 caller (vendor_ip_norm): its only range cannot be removed
    expect(await ranges()).toEqual(["203.0.113.0/25"]);
    expect(await setIpAllowlistRange(consoleDb, as(poTok, "::ffff:203.0.113.10"), "203.0.113.0/25", "", false)).toMatchObject({ ok: false, reason: "own_range" });
  });

  it("two concurrent removes of the two ranges holding the caller: exactly one succeeds, the caller is never locked out", async () => {
    expect(await setIpAllowlistRange(consoleDb, as(poTok), "203.0.113.0/26", "Kantor vendor lantai 2", true)).toMatchObject({ ok: true });
    // Hold the allowlist lock so both removes are queued behind it, then release: the second must see the first's commit.
    const holder = await op.connect();
    try {
      await holder.query("begin");
      await holder.query(`select pg_advisory_xact_lock(hashtextextended('vendor_ip_allowlist', 0))`);
      const both = Promise.all([
        setIpAllowlistRange(consoleDb, as(poTok), "203.0.113.0/25", "", false),
        setIpAllowlistRange(consoleDb, as(poTok), "203.0.113.0/26", "", false),
      ]);
      for (let k = 0; k < 200 && (await h.admin.query(`select count(*)::int n from pg_locks where locktype = 'advisory' and not granted`)).rows[0].n < 2; k++) {
        await new Promise((r) => setTimeout(r, 25));
      }
      await holder.query("commit");
      const res = await both;
      expect(res.filter((r) => r.ok).length).toBe(1);
      expect(res.filter((r) => !r.ok && r.reason === "own_range").length).toBe(1);
    } finally {
      holder.release();
    }
    const left = await ranges();
    expect(left).toHaveLength(1);
    expect((await h.admin.query(`select $1::inet <<= $2::cidr as held`, [IP, left[0]])).rows[0].held).toBe(true);
    const p = await readVendorProfile(consoleDb, as(poTok));
    expect(p.ok).toBe(true); // still allowed in
  });
});

describe("TEN-17 negatives for the new entry points", () => {
  it("clinic_app cannot execute them; the console role reads no tenant table", async () => {
    await expect(appPoolRole.query(`select vendor_console_staff_roles('a', 'b', null, array['support'], array['support'])`)).rejects.toMatchObject({ code: "42501" });
    await expect(appPoolRole.query(`select vendor_console_ip_allowlist_set('a', 'b', '192.0.2.0/24', 'x', true)`)).rejects.toMatchObject({ code: "42501" });
    for (const t of ["patients", "visits", "stock_batches", "opened_vials", "vendor_ip_allowlist", "vendor_staff_roles"]) {
      await expect(consoleDb.query(`select 1 from ${t} limit 1`), t).rejects.toMatchObject({ code: "42501" });
    }
    // without a session nothing is written or logged
    const n0 = (await h.admin.query(`select count(*)::int n from vendor_actions`)).rows[0].n;
    expect(await setIpAllowlistRange(consoleDb, as("no-such-token"), "192.0.2.0/24", "Kantor lain", true)).toMatchObject({ ok: false, reason: "no_session" });
    expect(await setMemberRoles(consoleDb, as("no-such-token"), await staffId(FIN), ["support"], ["vendor_finance"])).toMatchObject({ ok: false, reason: "no_session" });
    expect((await h.admin.query(`select count(*)::int n from vendor_actions`)).rows[0].n).toBe(n0);
  });
});
