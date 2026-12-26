// IAM-15 through KlinikMu (drizzle/0415, src/modules/vendor/recovery): the only Owner, an account of two clinics and a person of the team. Real PostgreSQL
// and Better Auth. Refused: approving one's own request, the person himself, support as approver, a late or withdrawn or used link, the other host, a clinic
// that asks for or reads another clinic's person, an asker who lost the role. After use: every session of both hosts ended, everybody told, reviewed once.
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askHelp, helpState, lookupRecovery, recoverWithLink } from "../../src/auth/recovery";
import { createAuth, type Auth } from "../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../src/modules/org/identity";
import { readHome } from "../../src/modules/vendor/home/home";
import { type Ask, askRecovery, closeRecovery, decideRecovery, readRecoveries } from "../../src/modules/vendor/recovery/recovery";
import { bootstrapVendor, createVendorStaff, decideVendorRequest, requestVendorAction, updateVendorStaff, type VendorCaller, vendorDualIdentityClinicDecide } from "../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { BASE_URL, Client, PASSPHRASE } from "./helpers";

const NEW = "perahu layar menepi 2027";
const NOTE = "Ditelepon balik ke nomor di kontrak, lalu panggilan video";
const IP = "203.0.113.10";
let h: Harness, authPool: pg.Pool, app: pg.Pool, desk: pg.Pool, owner: pg.Pool;
let auth: Auth, vendorAuth: Auth;
let n = 0;
type Person = { acc: string; id: string; email: string; tok: string };
let po: Person, po2: Person, sup: Person, fin: Person;

const session = async (acc: string, surface = "vendor") => {
  const tok = `tok${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', $3, now())`, [acc, tok, surface]);
  return tok;
};
const as = (p: Person) => ({ token: p.tok, ip: IP });
const caller = (p: Person): VendorCaller => ({ accountId: p.acc, ip: IP, mfaAt: new Date() });
async function account(name: string) {
  const email = `pulih-km${++n}@klinik-sintetis.test`;
  const acc = (await auth.createStaffAccount({ email, name, password: PASSPHRASE })).id;
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [acc]);
  return { acc, email };
}
async function member(name: string, roles: string[]): Promise<Person> {
  const a = await account(name);
  const c = await owner.connect();
  try {
    if (roles.includes("boot")) await bootstrapVendor(c, a.acc, name, "203.0.113.0/24", "Kantor");
    else await createVendorStaff(c, caller(po), a.acc, name, roles as ["support"]);
  } finally { c.release(); }
  return { ...a, id: (await h.admin.query(`select id from vendor_staff where account_id = $1`, [a.acc])).rows[0].id, tok: await session(a.acc) };
}

beforeAll(async () => {
  h = await createHarness();
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 6 }, AUTH_GROUP_ROLE);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  desk = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 6 }, VENDOR_GROUP_ROLE);
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  const base = { pool: authPool, secret: randomBytes(32).toString("base64"), rateLimit: false, sleep: async () => {} } as const;
  auth = createAuth({ ...base, baseURL: BASE_URL, roles: roleSource(app) });
  vendorAuth = createAuth({ ...base, baseURL: "https://vendor.test", surface: "vendor", allowAddress: async () => true, roles: async () => [] });
  po = await member("Rani Pemilik", ["boot"]);
  po2 = await member("Bima Pemilik", ["platform_owner"]);
  sup = await member("Sari Dukungan", ["support"]);
  fin = await member("Keuangan", ["vendor_finance"]);
});
afterAll(async () => {
  for (const p of [owner, desk, app, authPool]) await p?.end();
  await h?.close();
});

type T = { tenantId: string; branchId: string };
async function clinic(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Klinik Sintetis ${++n}`]);
  const branchId = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, branchId };
}
async function join(t: T, a: { acc: string; email: string }, role: "owner" | "admin_pusat" | "fo_cashier", name = `Orang ${++n}`) {
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: a.acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (role === "fo_cashier") await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
  return { ...a, staffId };
}
const newOwner = async (t: T) => join(t, await account("Owner"), "owner");
const asOwner = async <R>(acc: string, t: T, fn: (db: pg.ClientBase) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, acc, { tenantId: t.tenantId, actingRole: "owner" }), fn);
const code = (x: Promise<unknown>) => x.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const ask = (p: Person, a: Partial<Ask>) =>
  askRecovery(desk, as(p), { requestId: null, tenantId: null, staffId: null, vendorStaffId: null, reached: "phone", met: "video", nameOk: true, note: NOTE, ...a });
const must = <X,>(r: { ok: true; data: X } | { ok: false; code: string; reason?: string }): X => {
  if (!r.ok) throw new Error(`${r.code} ${r.reason}`);
  return r.data;
};
const row = async (id: string) => (await h.admin.query(`select * from platform_recovery_requests where id = $1`, [id])).rows[0];
const sessions = async (acc: string) => (await h.admin.query(`select count(*)::int as n from auth_session where user_id = $1`, [acc])).rows[0].n as number;
async function open(t: T, staffId: string) {
  const { id } = must(await ask(sup, { tenantId: t.tenantId, staffId }));
  return { id, token: must(await decideRecovery(desk, as(po), id, true, "")).token! };
}
const matters = async (p: Person) => must(await readHome(desk, as(p))).queue.filter((m) => m.kind.startsWith("recovery")).map((m) => [m.kind, m.id, m.waits]);

describe("the only Owner of a clinic", () => {
  it("support checks and asks, a Pemilik Platform approves, the link opens the account once; both hosts end, everybody is told, one review", async () => {
    const t = await clinic();
    const o = await newOwner(t);
    await join(t, await account("Admin"), "admin_pusat");
    await session(o.acc, "app");
    const list = must(await readRecoveries(desk, as(sup), t.tenantId));
    expect(list.clinic!.people.map((x) => x.id)).toEqual([o.staffId]);
    expect(list.team).toBeNull(); // only a Pemilik Platform reads the team
    expect(JSON.stringify(list)).not.toContain(o.email);

    const { id } = must(await ask(sup, { tenantId: t.tenantId, staffId: o.staffId }));
    expect(await matters(po)).toEqual([["recovery", id, false]]);
    expect(await matters(sup)).toEqual([["recovery", id, true]]);
    const { token, vendor } = must(await decideRecovery(desk, as(po), id, true, ""));
    expect(vendor).toBe(false);
    const r = await row(id);
    expect(r).toMatchObject({ state: "open", token_hash: createHash("sha256").update(token!).digest("hex") });
    expect(r.expires_at - r.approved_at).toBeLessThanOrEqual(30 * 60_000);

    // The other host does not know it; this one shows the person and the clinic.
    expect(await lookupRecovery(desk, token!, "vendor")).toBeNull();
    expect(await recoverWithLink(desk, vendorAuth, token!, NEW, "vendor")).toBe("gone");
    expect(await lookupRecovery(app, token!)).toMatchObject({ accountId: o.acc, email: o.email });
    expect(await recoverWithLink(app, auth, token!, "pendek")).toHaveProperty("policy");
    const out = await Promise.all([recoverWithLink(app, auth, token!, NEW), recoverWithLink(app, auth, token!, "jembatan merah putih 1945")]);
    expect(out.toSorted()).toEqual(["gone", "ok"]);
    expect(await sessions(o.acc)).toBe(0);
    expect((await h.admin.query(`select two_factor_enabled as on from auth_user where id = $1`, [o.acc])).rows[0].on).toBe(false);
    expect((await new Client(auth).signIn(o.email)).status).toBe(401);
    expect((await row(id)).state).toBe("used");
    expect(await lookupRecovery(app, token!)).toBeNull();

    const notes = (await h.admin.query(`select type, recipient_role as role, recipient_staff_id as staff from notifications where subject_id = $1 order by type, role nulls first`, [id])).rows;
    expect(notes).toEqual(["platform_recovery_issued", "platform_recovery_used"].flatMap((type) => [{ type, role: null, staff: o.staffId }, { type, role: "admin_pusat", staff: null }, { type, role: "owner", staff: null }]));
    expect((await h.admin.query(`select reason_code from audit_events where tenant_id = $1 and object_kind = 'account_recovery'`, [t.tenantId])).rows).toEqual([{ reason_code: "platform_recovery_used" }]);

    expect(await matters(po2)).toEqual([["recovery_used", id, false]]);
    expect(await closeRecovery(desk, as(sup), id, true)).toMatchObject({ ok: false, reason: "role_not_held" });
    must(await closeRecovery(desk, as(po2), id, true));
    expect(await closeRecovery(desk, as(po), id, true)).toMatchObject({ ok: false, reason: "recovery_moved" });
    expect(await matters(po2)).toEqual([]);
  });

  it("refuses: own approval, support and finance as approver, a second request, missing evidence, a plain staff member, another clinic's person", async () => {
    const t = await clinic(), other = await clinic();
    const o = await newOwner(t);
    const cashier = await join(t, await account("Kasir"), "fo_cashier");
    const base = { tenantId: t.tenantId, staffId: o.staffId };
    expect(await ask(fin, base)).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await ask(sup, { ...base, nameOk: false })).toMatchObject({ ok: false, reason: "recovery_name" });
    expect(await ask(sup, { ...base, note: "pendek" })).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await ask(sup, { ...base, met: "" })).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await ask(sup, { ...base, staffId: cashier.staffId })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await ask(sup, { ...base, tenantId: other.tenantId })).toMatchObject({ ok: false, reason: "not_found" });
    const twice = await Promise.all([ask(po, base), ask(po, base)]);
    expect(twice.filter((x) => x.ok)).toHaveLength(1);
    expect(twice.find((x) => !x.ok)).toMatchObject({ reason: "recovery_open" });
    const id = (twice.find((x) => x.ok) as { data: { id: string } }).data.id;
    expect(await decideRecovery(desk, as(po), id, true, "")).toMatchObject({ ok: false, reason: "recovery_asker" });
    expect(await decideRecovery(desk, as(sup), id, true, "")).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await decideRecovery(desk, as(po2), id, false, "")).toMatchObject({ ok: false, reason: "invalid_input" });
    must(await decideRecovery(desk, as(po2), id, false, "Nama di KTP berbeda"));
    expect(await row(id)).toMatchObject({ state: "rejected", close_reason: "Nama di KTP berbeda", token_hash: null });
    expect(await decideRecovery(desk, as(po2), id, true, "")).toMatchObject({ ok: false, reason: "recovery_moved" });
  });

  it("a link that was withdrawn, ran out, or whose asker or clinic is gone opens nothing", async () => {
    const t = await clinic();
    const o = await newOwner(t);
    const a = await open(t, o.staffId);
    must(await closeRecovery(desk, as(sup), a.id, false));
    expect(await recoverWithLink(app, auth, a.token, NEW)).toBe("gone");

    const late = "a".repeat(43);
    await h.admin.query(`insert into platform_recovery_requests (account_id, tenant_id, staff_id, state, created_at, expires_at, asked_by, asked_as, asked_at, reached_by, met_by, identity_note, approved_by, approved_at, token_hash)
      values ($1, $2, $3, 'open', now() - interval '1 hour', now() - interval '1 minute', $4, 'support', now() - interval '1 hour', 'phone', 'video', $5, $6, now() - interval '31 minutes', $7)`,
      [o.acc, t.tenantId, o.staffId, sup.id, NOTE, po.id, createHash("sha256").update(late).digest("hex")]);
    expect(await recoverWithLink(app, auth, late, NEW)).toBe("gone");

    const b = await open(t, o.staffId); // the late one no longer stands in the way
    const c = await owner.connect();
    try {
      await updateVendorStaff(c, caller(po), sup.id, ["support"], "suspended");
      expect(await lookupRecovery(app, b.token)).toBeNull(); // the page says it before a password is typed
      expect(await recoverWithLink(app, auth, b.token, NEW)).toBe("gone");
      await updateVendorStaff(c, caller(po), sup.id, ["support"], "active");
    } finally { c.release(); }
    await h.admin.query(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [t.tenantId]).catch(() => undefined);
    const closed = (await h.admin.query(`select lifecycle_state as s from tenants_registry where id = $1`, [t.tenantId])).rows[0].s === "closed";
    if (closed) expect(await recoverWithLink(app, auth, b.token, NEW)).toBe("gone");
    expect((await new Client(auth).signIn(o.email)).status).toBe(200); // nothing changed for the account
  });
});

describe("an account of two clinics", () => {
  it("the clinic's Owner asks, a console person checks, another approves; both clinics are told; no other clinic sees or asks", async () => {
    const [t, u, x] = [await clinic(), await clinic(), await clinic()];
    const [o, uo, xo] = [await newOwner(t), await newOwner(u), await newOwner(x)];
    const a = await account("Kasir dua klinik");
    const here = await join(t, a, "fo_cashier"), there = await join(u, a, "fo_cashier");
    const single = await join(t, await account("Kasir satu klinik"), "fo_cashier");
    expect(await asOwner(o.acc, t, (db) => helpState(db, single.staffId))).toMatchObject({ byPlatform: false, state: null });
    expect(await code(asOwner(o.acc, t, (db) => askHelp(db, single.staffId, NOTE)))).toBe("ERR_NOT_FOUND");
    expect(await code(asOwner(o.acc, t, (db) => askHelp(db, o.staffId, NOTE)))).toBe("ERR_FORBIDDEN");
    expect(await code(asOwner(xo.acc, x, (db) => askHelp(db, here.staffId, NOTE)))).toBe("ERR_NOT_FOUND");
    const id = await asOwner(o.acc, t, (db) => askHelp(db, here.staffId, NOTE));
    expect(await code(asOwner(uo.acc, u, (db) => askHelp(db, there.staffId, NOTE)))).toBe("ERR_VERSION_CONFLICT");
    expect(await asOwner(o.acc, t, (db) => helpState(db, here.staffId))).toMatchObject({ byPlatform: true, state: "wanted" });
    expect(await asOwner(uo.acc, u, (db) => helpState(db, there.staffId))).toMatchObject({ byPlatform: true, state: null });
    expect(await asOwner(xo.acc, x, (db) => helpState(db, here.staffId))).toBeNull();
    await expect(asOwner(o.acc, t, (db) => db.query(`select * from platform_recovery_requests`))).rejects.toMatchObject({ code: "42501" });

    expect(await matters(sup)).toEqual([["recovery_wanted", id, false]]);
    expect(await decideRecovery(desk, as(po), id, true, "")).toMatchObject({ ok: false, reason: "recovery_moved" }); // nobody checked yet
    must(await ask(sup, { requestId: id }));
    expect(await ask(sup, { requestId: id })).toMatchObject({ ok: false, reason: "recovery_moved" });
    const { token } = must(await decideRecovery(desk, as(po), id, true, ""));
    expect(await recoverWithLink(app, auth, token!, NEW)).toBe("ok");
    for (const c of [t, u]) {
      expect((await h.admin.query(`select count(*)::int as n from notifications where tenant_id = $1 and subject_id = $2 and type = 'platform_recovery_used'`, [c.tenantId, id])).rows[0].n).toBe(3);
      expect((await h.admin.query(`select count(*)::int as n from audit_events where tenant_id = $1 and object_id = $2 and reason_code = 'platform_recovery_used'`, [c.tenantId, id])).rows[0].n).toBe(1);
    }
    must(await closeRecovery(desk, as(po), id, true));
  });
});

describe("a person of tim KlinikMu", () => {
  it("only a Pemilik Platform asks, never for himself, another one approves; the link works on the vendor host only", async () => {
    expect(await ask(sup, { vendorStaffId: fin.id })).toMatchObject({ ok: false, reason: "role_not_held" });
    expect(await ask(po, { vendorStaffId: po.id })).toMatchObject({ ok: false, reason: "recovery_self" });
    // Two Pemilik Platform, and one of them is the person: nobody is left to approve, so it is said before anything waits.
    expect(await ask(po, { vendorStaffId: po2.id })).toMatchObject({ ok: false, reason: "recovery_no_approver" });
    await member("Citra Pemilik", ["platform_owner"]);
    const mine = must(await ask(po, { vendorStaffId: po2.id }));
    expect(await decideRecovery(desk, as(po2), mine.id, true, "")).toMatchObject({ ok: false, reason: "recovery_self" }); // the person approves nothing
    must(await closeRecovery(desk, as(po), mine.id, false));

    const { id } = must(await ask(po, { vendorStaffId: fin.id }));
    const { token, vendor } = must(await decideRecovery(desk, as(po2), id, true, ""));
    expect(vendor).toBe(true);
    expect(await lookupRecovery(app, token!)).toBeNull();
    expect(await recoverWithLink(app, auth, token!, NEW)).toBe("gone");
    expect(await lookupRecovery(desk, token!, "vendor")).toMatchObject({ accountId: fin.acc, clinic: null });
    expect(await recoverWithLink(desk, vendorAuth, token!, NEW, "vendor")).toBe("ok");
    expect(await sessions(fin.acc)).toBe(0);
    expect((await h.admin.query(`select action, outcome from vendor_actions where object_id = $1 order by seq desc limit 1`, [id])).rows[0]).toEqual({ action: "recovery_use", outcome: "success" });
  });
});

// Outside review, 25 December (0433).
describe("a person of a clinic who also works in tim KlinikMu", () => {
  it("is asked for as one of the team only, also when the clinic wishes it or he joined the team in between; the wish itself stays possible", async () => {
    const t = await clinic();
    const boss = await newOwner(t);
    // IAM-10: one account on both sides needs the yes of the clinic's Owner and of a Pemilik Platform.
    const both = async (accountId: string) => {
      const c = await owner.connect();
      try {
        const id = await requestVendorAction(c, caller(po2), t.tenantId, { kind: "dual_identity", accountId }, "Membantu klinik sebagai staf sementara");
        expect(await asOwner(boss.acc, t, (db) => vendorDualIdentityClinicDecide(db, id, true))).toBe("approved");
        expect(await decideVendorRequest(c, caller(po), id, true)).toBe("approved");
      } finally { c.release(); }
    };
    const m = await member("Dua Peran", ["support"]);
    await both(m.acc);
    const o = await join(t, m, "owner");
    expect(await ask(sup, { tenantId: t.tenantId, staffId: o.staffId })).toMatchObject({ ok: false, reason: "recovery_team" });
    expect(await asOwner(boss.acc, t, (db) => helpState(db, o.staffId))).toMatchObject({ byPlatform: true, state: null });
    const wish = await asOwner(boss.acc, t, (db) => askHelp(db, o.staffId, NOTE));
    expect(await ask(sup, { requestId: wish })).toMatchObject({ ok: false, reason: "recovery_team" });
    // The wish cannot go on, so it must not stand in the way of the team's own request; a refused one leaves it alone.
    expect(await ask(po, { vendorStaffId: m.id, nameOk: false })).toMatchObject({ ok: false, reason: "recovery_name" });
    expect((await row(wish)).state).toBe("wanted");
    const team = must(await ask(po, { vendorStaffId: m.id })).id;
    expect(await row(wish)).toMatchObject({ state: "cancelled", asked_by: null });
    expect(await code(asOwner(boss.acc, t, (db) => askHelp(db, o.staffId, NOTE)))).toBe("ERR_VERSION_CONFLICT");
    expect(await ask(po, { vendorStaffId: m.id })).toMatchObject({ ok: false, reason: "recovery_open" });
    must(await closeRecovery(desk, as(po), team, false));

    const late = await newOwner(t);
    await both(late.acc);
    const a = await open(t, late.staffId);
    const c = await owner.connect();
    try { await createVendorStaff(c, caller(po), late.acc, "Baru Bergabung", ["support"]); } finally { c.release(); }
    expect(await lookupRecovery(app, a.token)).toBeNull();
    expect(await recoverWithLink(app, auth, a.token, NEW)).toBe("gone");
  });
});

it("a second clinic that was closed meanwhile does not stop the recovery", async () => {
  const [t, u] = [await clinic(), await clinic()];
  const a = await account("Owner dua klinik");
  const here = await join(t, a, "owner");
  await join(u, a, "owner");
  const { token } = await open(t, here.staffId);
  await owner.query(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [u.tenantId]);
  expect(await recoverWithLink(app, auth, token, NEW)).toBe("ok");
});

it("history only moves forward and is never deleted", async () => {
  const t = await clinic();
  const { id } = await open(t, (await newOwner(t)).staffId);
  await expect(owner.query(`update platform_recovery_requests set approved_by = $2 where id = $1`, [id, po2.id])).rejects.toMatchObject({ code: "42501" });
  await expect(owner.query(`update platform_recovery_requests set state = 'checked' where id = $1`, [id])).rejects.toMatchObject({ code: "42501" });
  await expect(owner.query(`delete from platform_recovery_requests where id = $1`, [id])).rejects.toMatchObject({ code: "42501" });
});
