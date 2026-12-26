// The one lock order of a clinic (0289, ARCHITECTURE.md "Lock order"): staff_access:<tenant>, then rows and the other keyed locks, then audit:<tenant>.
// The same database is taken from 0288 (the page and booking races end in 40P01) to 0289 (they do not; those of the vendor console, the lookup workers and
// the evidence do) to HEAD with 0307 (none does, and no function body takes the locks another way).
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { runMigrations } from "../../src/db/migrate";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { verifyChain } from "../../src/modules/audit/audit";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testClient, testPool } from "../rls/harness";
import { lockOrderFindings, type Finding } from "./lock-order";
import { migrationsUpTo } from "./migrations-up-to";

// Service functions that write an audit row without staff_access. Each runs alone in its transaction (a worker statement), so no staff_access can follow.
const OWN_TRANSACTION = new Set(["satusehat_practitioner_lookup_claim", "satusehat_practitioner_lookup_expire_tenant", "vendor_billing_bayar_finish"]);
// The clinic is made in this very transaction, so nobody else can hold or want its locks; the audit row before it belongs to a refusal, which returns.
// vendor_console_demo_tenant_create calls it; a clinic that was there already is held before its first audit row (0439).
// Each finding is named with its way, so that any other lock in these two functions still fails. staff_access is only ever that of the new clinic (the trigger of its
// first branch); on tenants_registry the demo command and branch_create both take no more than a key share, which do not wait for each other.
const NEW_CLINIC = new Set([
  "vendor_console_tenant_create: audit before staff_access (vendor_console_tenant_create > vendor_log)",
  "vendor_console_tenant_create: vendor_staff before staff_access (vendor_console_tenant_create > vendor_console_writer > vendor_guard)",
  "vendor_console_demo_tenant_create: audit before staff_access (vendor_console_demo_tenant_create > vendor_console_tenant_create > vendor_log)",
  "vendor_console_demo_tenant_create: vendor_staff before staff_access (vendor_console_demo_tenant_create > vendor_console_writer > vendor_guard)",
  "vendor_console_demo_tenant_create: tenants_registry before staff_access (vendor_console_demo_tenant_create)",
]);

type P = { tenantId: string; staffId: string; role: Role };
let h: Harness; let appUrl: string; let ownerPool: pg.Pool; let dirs: string[] = []; let n = 0;
let before: Fns; let after: Fns; let findings: { before: Finding[]; head: Finding[] };
const raced: Record<string, string[]> = {}; let vendorTokens: [string, string]; let recovery: Awaited<ReturnType<typeof recoveryRaces>>;

type Fns = Map<string, { def: string; facts: string }>;
async function capture(): Promise<Fns> {
  const f = await h.admin.query<{ k: string; def: string; facts: string }>(`select p.oid::regprocedure::text as k, pg_get_functiondef(p.oid) as def,
       concat_ws('|', p.prosecdef, p.provolatile, p.proowner, p.proconfig::text, p.proacl::text, pg_get_function_result(p.oid)) as facts
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`);
  return new Map(f.rows.map((x) => [x.k, x]));
}
async function tenant(): Promise<{ tenantId: string; branch: string }> {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Sintetis ${++n}`]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, branch };
}
async function person(tenantId: string, role: Role, branch?: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`lock${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(ownerPool, { tenantId, accountId: acc, displayName: `Staf ${n}` });
  const rid = await assignRole(h.admin, { tenantId, staffId, role });
  if (branch) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: branch });
  return { tenantId, staffId, role };
}
const settle = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code ?? "?");
async function connect(url: string) {
  const c = testClient({ connectionString: url });
  await c.connect();
  return { c, pid: (await c.query("select pg_backend_pid() pid")).rows[0].pid as number };
}
const bind = (c: pg.Client, p: P) => c.query(
  `select set_config('app.tenant_id', $1, true), set_config('app.allowed_branch_ids', '*', true), set_config('app.active_branch_id', '', true),
          set_config('app.staff_id', $2, true), set_config('app.roles', $3, true)`, [p.tenantId, p.staffId, p.role]);
/** Until `p` is done or its backend waits for a lock. */
async function restsOrWaits(pid: number, p: Promise<unknown>) {
  let done = false;
  void p.finally(() => { done = true; }).catch(() => {});
  for (const end = performance.now() + 10_000; !done; await new Promise((r) => setTimeout(r, 15))) {
    if ((await h.admin.query(`select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'`, [pid])).rowCount) return;
    if (performance.now() > end) throw new Error(`backend ${pid} neither done nor waiting`);
  }
}
const AUDIT = `select audit_append('clinical_read', 'medical_record', null, 'success')`;
const READER = `select stock_context()`; // tenant_actor_lock, no audit row
const STAFF = (t: string) => `select pg_advisory_xact_lock(hashtextextended('staff_access:${t}', 0))`;

/** Two transactions: A does `a1`; B does its steps as far as it gets; A does `a2` and commits; B ends. Both outcomes. */
async function race(url: string, p: P | null, a: [string, string], b: string[]): Promise<string[]> {
  const A = await connect(url); const B = await connect(url);
  try {
    for (const x of [A, B]) { await x.c.query("begin"); if (p) await bind(x.c, p); }
    await A.c.query(a[0]);
    const other = (async () => { for (const s of [...b, "commit"]) await B.c.query(s); })();
    const otherEnd = settle(other);
    await restsOrWaits(B.pid, other);
    const own = await settle(A.c.query(a[1]));
    await A.c.query(own === "ok" ? "commit" : "rollback");
    return [own, await otherEnd];
  } finally {
    await A.c.end().catch(() => {}); await B.c.end().catch(() => {});
  }
}
/** A booking hold that has run out; the rows stand as the booking writers leave them, the guards are off for the set-up only. */
async function expiredHold(): Promise<string> {
  const t = await tenant();
  const doctor = await person(t.tenantId, "doctor", t.branch);
  await h.admin.query("begin");
  await h.admin.query("set local session_replication_role = replica");
  const id = (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, state, hold_until, starts_at, ends_at, channel, created_by, created_as)
    values ($1, $2, $1, $1, $3, 'held', now() - interval '1 minute', now() + interval '1 day', now() + interval '1 day 1 hour', 'staff', $3, 'fo_cashier') returning id`, [t.tenantId, t.branch, doctor.staffId])).rows[0].id;
  await h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    select tenant_id, branch_id, id, 'staff', performer_staff_id, starts_at, ends_at from appointments where id = $1 and tenant_id = $2`, [id, t.tenantId]);
  await h.admin.query("commit");
  return t.tenantId;
}
/** `first` and then `second` wait for what a third connection holds (`held`); it lets go, and both go on. Both outcomes, in order. */
async function raceBehind(held: string[], first: string, second: string): Promise<string[]> {
  const [C, A, B] = await Promise.all([0, 1, 2].map(() => connect(h.ownerUrl())));
  try {
    await C.c.query("begin");
    for (const s of held) await C.c.query(s);
    const ends: Promise<string>[] = [];
    for (const [x, sql] of [[A, first], [B, second]] as const) {
      const run = x.c.query(sql);
      ends.push(settle(run));
      await restsOrWaits(x.pid, run);
    }
    await C.c.query("commit");
    return await Promise.all(ends);
  } finally { for (const x of [C, A, B]) await x.c.end().catch(() => {}); }
}
const AUDIT_KEY = (t: string) => `select pg_advisory_xact_lock(hashtextextended('audit:${t}', 0))`;
/** Two platform owners at the vendor's console: [token of the one who invites, token of the one who approves]. */
async function vendorOwners(): Promise<[string, string]> {
  const acc = async () => (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`lock${++n}@vendor-sintetis.test`])).rows[0].id as string;
  const [a, b] = [await acc(), await acc()];
  const c = await connect(h.ownerUrl());
  await bootstrapVendor(c.c as unknown as pg.PoolClient, a, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
  await createVendorStaff(c.c as unknown as pg.PoolClient, { accountId: a, ip: "203.0.113.10", mfaAt: new Date() }, b, "Pemilik Platform Kedua", ["platform_owner"]);
  await c.c.end();
  const token = async (id: string) => (await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now()) returning token`,
    [id, randomBytes(24).toString("hex")])).rows[0].token as string;
  return [await token(a), await token(b)];
}
/** The first Owner opens the link while the vendor presses a button for the same invitation. */
async function ownerJoins(vendor: (invitation: string, tenantId: string) => string): Promise<string[]> {
  const { tenantId } = await tenant();
  const email = `lock${++n}@klinik-sintetis.test`; const hash = randomBytes(32).toString("hex");
  const account = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [email])).rows[0].id as string;
  const q = async (sql: string, v: unknown[]) => { const r = (await h.admin.query(sql, v)).rows[0].r as { ok: boolean; invitation_id: string }; expect(r).toMatchObject({ ok: true }); return r; };
  const { invitation_id: id } = await q(`select vendor_console_owner_invite($1, '203.0.113.10', $2, 'Pemilik Sintetis', $3) r`, [vendorTokens[0], tenantId, email]);
  await q(`select vendor_console_owner_invite_approve($1, '203.0.113.10', $2, $3) r`, [vendorTokens[1], id, hash]);
  const out = await raceBehind([AUDIT_KEY(tenantId)], `select * from tenant_owner_invite_accept('${hash}', '${account}')`, vendor(id, tenantId));
  if (out[0] === "ok") expect((await h.admin.query(`select state from tenant_owner_invitations where id = $1`, [id])).rows).toEqual([{ state: "accepted" }]);
  return out;
}
/** Two workers take overdue NIK lookups of two clinics whose rows lie mixed (a FOR loop reads ten rows, then fifty). */
async function twoWorkers(): Promise<string[]> {
  const [lo, hi] = [(await tenant()).tenantId, (await tenant()).tenantId].sort();
  await h.admin.query("begin");
  await h.admin.query("set local session_replication_role = replica");
  for (const [t, count] of [[hi, 10], [lo, 5], [hi, 5], [lo, 10]] as const) await h.admin.query(
    `insert into satusehat_practitioner_lookups (tenant_id, staff_id, branch_id, environment, nik_enc, command_key, requested_by, requested_as, requested_at, expires_at)
     select $1, uuid_generate_v7(), $1, 'sandbox', 'v1.1.a.b.c', $2 || g, $1, 'owner', now() - interval '1 hour', now() - interval '45 minutes' from generate_series(1, $3::int) g`, [t, `lock${++n}-${randomUUID()}-`, count]);
  await h.admin.query("commit");
  const claim = `select satusehat_practitioner_lookup_claim()`;
  const out = await raceBehind([AUDIT_KEY(lo), AUDIT_KEY(hi)], claim, claim);
  await h.admin.query(claim); // what a lost worker left
  expect((await h.admin.query(`select count(*)::int n from satusehat_practitioner_lookups where state <> 'expired'`)).rows[0].n).toBe(0);
  return out;
}
async function vendorRaces(): Promise<void> {
  (raced.approve ??= []).push((await ownerJoins((id) => `select vendor_console_owner_invite_approve('${vendorTokens[1]}', '203.0.113.10', '${id}', '${"a".repeat(64)}')`)).sort().join(" "));
  (raced.invite ??= []).push((await ownerJoins((_, t) => `select vendor_console_owner_invite('${vendorTokens[0]}', '203.0.113.10', '${t}', 'Pemilik Lain', 'lain@klinik-sintetis.test')`)).sort().join(" "));
  (raced.workers ??= []).push((await twoWorkers()).sort().join(" "));
  // An action that asks for the evidence of its feature first and then runs its command; somebody decides that evidence.
  const { tenantId } = await tenant();
  const owner = await person(tenantId, "owner");
  await h.admin.query(`insert into evidence_items (tenant_id, obligation_key) values ($1, 'tax_advice')`, [tenantId]);
  const item = `select 1 from evidence_items where tenant_id = '${tenantId}' and obligation_key = 'tax_advice' for update`;
  (raced.gate ??= []).push((await race(h.ownerUrl(), owner, [`select feature_gate_lock('vat_on_invoices')`, READER], [STAFF(tenantId), item])).sort().join(" "));
}
/** The clinic's Owner asks KlinikMu for a recovery while a request has run out; the console asks for, and then approves, the recovery of another Owner of the clinics. Every
 *  one of them closes the request that ran out. Outcomes and what came of the two console commands. */
async function recoveryRaces(): Promise<{ ask: string[]; decide: string[]; states: string[] }> {
  const [t1, t2] = [(await tenant()).tenantId, (await tenant()).tenantId].sort();
  const [boss1, boss2, late1, late2] = [await person(t1, "owner"), await person(t2, "owner"), await person(t1, "owner"), await person(t2, "owner")];
  const both = await person(t1, "owner");
  const account = (await h.admin.query(`select m.account_id a from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id where s.id = $1`, [both.staffId])).rows[0].a as string;
  const { staffId } = await createMembership(ownerPool, { tenantId: t2, accountId: account, displayName: "Pemilik Dua Klinik" });
  await assignRole(h.admin, { tenantId: t2, staffId, role: "owner" });
  await h.admin.query("begin");
  await h.admin.query("set local session_replication_role = replica");
  for (const x of [late1, late2]) await h.admin.query(`insert into platform_recovery_requests (account_id, tenant_id, staff_id, state, expires_at, wanted_by, wanted_note)
    select m.account_id, s.tenant_id, s.id, 'wanted', now() - interval '1 minute', s.id, 'Ponsel hilang, sintetis' from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id where s.id = $1`, [x.staffId]);
  await h.admin.query("commit");
  const holds = (p: P) => `select set_config('app.tenant_id', '${p.tenantId}', true), set_config('app.allowed_branch_ids', '*', true), set_config('app.active_branch_id', '', true),
    set_config('app.staff_id', '${p.staffId}', true), set_config('app.roles', '${p.role}', true); ${STAFF(p.tenantId)}`;
  const wish = (p: P) => `select account_recovery_help_ask('${p.staffId}', 'Ponsel hilang, sintetis')`;
  const ask = await race(h.ownerUrl(), null, [holds(boss1), wish(late1)],
    [`select vendor_console_recovery_ask('${vendorTokens[0]}', '203.0.113.10', null, '${t1}', '${both.staffId}', null, 'phone', 'video', true, 'KTP dicocokkan, sintetis')`]);
  const request = async () => (await h.admin.query(`select id, state from platform_recovery_requests where account_id = $1`, [account])).rows as { id: string; state: string }[];
  const asked = await request();
  const decide = await race(h.ownerUrl(), null, [holds(boss2), wish(late2)],
    [`select vendor_console_recovery_decide('${vendorTokens[1]}', '203.0.113.10', '${asked[0]?.id}', true, '${"b".repeat(64)}', null)`]);
  return { ask, decide, states: [...asked, ...await request()].map((r) => r.state) };
}
async function races(): Promise<void> {
  const { tenantId } = await tenant();
  const owner = await person(tenantId, "owner");
  // A page that wrote its access entry first and then reads; another transaction that took staff_access first and then writes its entry.
  (raced.page ??= []).push((await race(appUrl, owner, [AUDIT, READER], [READER, AUDIT])).sort().join(" "));
  // The front desk holds staff_access; a visitor looks at the free times while a hold has run out; the front desk books (and expires the same hold).
  const t = await expiredHold();
  const expire = `select booking_expire_holds('${t}')`;
  (raced.booking ??= []).push((await race(h.ownerUrl(), null, [STAFF(t), expire], [expire])).sort().join(" "));
}

beforeAll(async () => {
  dirs = ["0288_notification_settled", "0289_one_lock_order"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  before = await capture();
  const first = await lockOrderFindings(h.admin, OWN_TRANSACTION);
  await races();
  await runMigrations(url, { folder: dirs[1] });
  after = await capture();
  await races();
  vendorTokens = await vendorOwners();
  await vendorRaces();
  await runMigrations(url);
  await vendorRaces();
  recovery = await recoveryRaces();
  findings = { before: first, head: await lockOrderFindings(h.admin, OWN_TRANSACTION) };
}, 300_000);
afterAll(async () => { await ownerPool?.end(); await h?.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("races", () => {
  it("a page that audits first and a writer: 40P01 before 0289, both done after", () => expect(raced.page).toEqual(["40P01 ok", "ok ok"]));
  it("a visitor's free times and the front desk's booking: 40P01 before 0289, both done after", () => expect(raced.booking).toEqual(["40P01 ok", "ok ok"]));

  it("an Owner who joins and a vendor who approves or invites once more: 40P01 before 0307, both done after", () => {
    expect(raced.approve).toEqual(["40P01 ok", "ok ok"]);
    expect(raced.invite).toEqual(["40P01 ok", "ok ok"]);
  });
  it("two workers with the overdue lookups of two clinics: 40P01 before 0307, both done after", () => expect(raced.workers).toEqual(["40P01 ok", "ok ok"]));
  it("a feature's evidence asked for before the command: 40P01 before 0307, both done after", () => expect(raced.gate).toEqual(["40P01 ok", "ok ok"]));

  it("the console asks for and approves a recovery while an Owner of the same clinics sends a wish: nobody waits in a circle", () =>
    expect(recovery).toEqual({ ask: ["ok", "ok"], decide: ["ok", "ok"], states: ["checked", "open"] }));

  it("many transactions in either order: none is lost, and the hash chain has no gap", async () => {
    const { tenantId } = await tenant();
    const people = await Promise.all([0, 1, 2].map(() => person(tenantId, "owner")));
    const pool = testPool({ connectionString: appUrl, max: 10 });
    const results = await Promise.all(Array.from({ length: 120 }, async (_, i) => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await bind(c as unknown as pg.Client, people[i % 3]);
        for (const s of i % 2 ? [AUDIT, READER, AUDIT] : [READER, AUDIT]) await c.query(s);
        await c.query("commit");
        return "ok";
      } catch (e) {
        await c.query("rollback").catch(() => {});
        return (e as { code?: string }).code ?? "?";
      } finally { c.release(); }
    }));
    await pool.end();
    expect(results.filter((r) => r !== "ok")).toEqual([]);
    const c = await connect(appUrl);
    await c.c.query("begin"); await bind(c.c, people[0]);
    const chain = await verifyChain(c.c, tenantId);
    const seq = (await c.c.query(`select count(*)::int n, max(seq)::int top from audit_events where tenant_id = $1`, [tenantId])).rows[0];
    await c.c.end();
    expect(chain).toBeNull();
    expect(seq.n).toBe(seq.top);
    expect(seq.n).toBeGreaterThanOrEqual(180);
  });

  it("a person whose access ends while the entry waits for staff_access is refused", async () => {
    const { tenantId } = await tenant();
    const a = await person(tenantId, "owner"); const b = await person(tenantId, "owner");
    const A = await connect(appUrl); const B = await connect(appUrl);
    await B.c.query("begin"); await bind(B.c, b);
    await A.c.query("begin"); await bind(A.c, a);
    await A.c.query(`select staff_end_membership($1)`, [b.staffId]);
    const entry = B.c.query(AUDIT);
    const end = entry.then(() => "ok", (e: { code?: string; message?: string }) => `${e.code} ${e.message}`);
    await restsOrWaits(B.pid, entry);
    await A.c.query("commit");
    expect(await end).toBe("42501 bound context ended while waiting for the audit lock");
    await A.c.end(); await B.c.end();
  });
});

describe("0289 itself", () => {
  it("replaces four functions and nothing around them", () => {
    expect([...before].filter(([k, f]) => after.get(k)?.def !== f.def).map(([k]) => k.split("(")[0]).sort())
      .toEqual(["audit_append", "booking_expire_holds", "real_patient_gate_assert", "tenant_owner_invite_accept"]);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [k, f] of before) expect(after.get(k)!.facts, k).toBe(f.facts);
  });
});

describe("the order in every function body", () => {
  const text = (f: Finding[]) => f.map((x) => `${x.fn}: ${x.what}`).filter((x) => !NEW_CLINIC.has(x.split(";")[0]));
  it("finds what 0289 and 0307 repaired", () => {
    const names = new Set(findings.before.map((f) => f.fn));
    for (const f of ["audit_append", "consent_visit", "public_booking_slots", "public_booking_otp_request", "tenant_owner_invite_accept",
      "vendor_console_owner_invite", "vendor_console_owner_invite_approve", "vendor_console_owner_invite_cancel"]) expect(names).toContain(f);
  });
  it("finds nothing at HEAD", () => expect(text(findings.head)).toEqual([]));

  it("finds a new function that takes the locks in the wrong order, also through a call or a trigger", async () => {
    const wrong = async (sql: string) => {
      await h.admin.query("begin");
      try {
        await h.admin.query(sql);
        await h.admin.query(`grant execute on function public.zz_wrong(uuid) to clinic_app`);
        return text(await lockOrderFindings(h.admin, OWN_TRANSACTION)).filter((x) => x.startsWith("zz_wrong"));
      } finally { await h.admin.query("rollback"); }
    };
    const fn = (body: string) => `create function public.zz_wrong(p uuid) returns void language plpgsql as $f$ begin ${body} end $f$;`;
    const audit = `perform pg_advisory_xact_lock(hashtextextended('audit:' || p::text, 0));`;
    const staff = `perform pg_advisory_xact_lock(hashtextextended('staff_access:' || p::text, 0));`;
    expect((await wrong(fn(`${audit} ${staff}`)))[0]).toContain("audit before staff_access");
    expect((await wrong(fn(audit)))[0]).toContain("audit without staff_access");
    expect((await wrong(fn(`perform 1 from public.appointments where id = p for update; perform public.tenant_actor_lock();`)))[0]).toContain("appointments before staff_access");
    expect((await wrong(fn(`update public.resource_reservations set active = false where id = p;`)))[0]).toContain("resource_reservations before staff_access");
    expect(await wrong(fn(`${staff} perform 1 from public.appointments where id = p for update; ${audit}`))).toEqual([]);
    expect(await wrong(fn(`-- ${audit}\n ${staff}`))).toEqual([]);
    // Branches: a lock taken only sometimes does not count behind the IF; one that is missing only where there is no clinic does.
    const row = `perform 1 from public.appointments where id = p for update;`;
    expect((await wrong(fn(`if random() > 0.5 then ${staff} end if; ${row} ${staff}`)))[0]).toContain("appointments before staff_access");
    expect(await wrong(fn(`if p is not null then ${staff} end if; ${row} ${audit}`))).toEqual([]);
    // A service that holds a row and then waits for the audit lock, when others ask for that row while they hold the audit lock.
    expect((await wrong(fn(`perform 1 from public.tenants_registry where id = p for update; ${audit}`))).join()).toContain("tenants_registry before audit without staff_access");
  });

  it("keeps the names of the service functions true", () => {
    for (const f of OWN_TRANSACTION) expect([...after.keys()].some((k) => k.startsWith(`${f}(`)), f).toBe(true);
  });

  it("src takes no audit lock of its own, and staff_access only in verifyStepUp and lockClinic", () => {
    const src = join(import.meta.dirname, "../../src");
    const hits = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => readFileSync(join(src, f), "utf8").split("\n").filter((l) => /advisory_xact_lock/.test(l) && /'(audit|staff_access):/.test(l) && !/^\s*(\/\/|\*)/.test(l)).map((l) => `${f}: ${/'(audit|staff_access)/.exec(l)![1]}`));
    expect(hits.sort()).toEqual(["auth/server.ts: staff_access", "lib/command.ts: staff_access"]);
  });
});
