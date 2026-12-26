// The counts beside menu items (counts.ts; 19 §2.0): each equals the list its item opens, for the same acting role and branch; a count that
// fails is absent, never 0, and leaves the others standing; another tenant's rows are never counted; no count takes the tenant's lock.
// Rows are written by the admin connection with their guards paused. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { onlineQueue } from "../../src/app/(app)/jadwal/daftar/model";
import type { Role } from "../../src/auth/policy";
import { type CountedPage, countedFor, countMenu, type MenuCounts, menuCounts, opensAt } from "../../src/components/shell/counts";
import { ROLE_LABEL } from "../../src/components/shell/nav";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { INBOX_READERS, listInbox } from "../../src/modules/approvals/inbox";
import { publish } from "../../src/modules/catalog/catalog";
import { leadList } from "../../src/modules/crm/leads/leads";
import { followupList } from "../../src/modules/crm/followups/followups";
import { inboxList } from "../../src/modules/messaging/inbox/inbox";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { listRequests } from "../../src/modules/clinical/requests/requests";
import { controlRequests } from "../../src/modules/treatment/record";
import { waitlistList } from "../../src/modules/scheduling/waitlist/waitlist";
import { calendar } from "../../src/modules/scheduling/appointments/appointments";
import { changeSetting } from "../../src/modules/settings/settings";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

process.env.DEPLOY_ENV = "local";
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
let A: T; let B: T;
let OWN: P; let FH: P; let CS: P; let MGR: P; let FO: P; let FO2: P; let BC: P; let DOC: P; let BOWN: P; let BCS: P; let BFH: P; let BDOC: P;

const one = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows[0].id as string;
async function tenant(name: string): Promise<T> {
  const tenantId = await one(`insert into tenants_registry (lifecycle_state) values ('live') returning id`);
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = (c: string, nm: string) => one(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm]);
  return { tenantId, b1: await br("MC1", "Kemang"), b2: await br("MC2", "Bintaro") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = await one(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`menu${++n}@klinik-sintetis.test`]);
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Menu ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const wide = TENANT_WIDE.includes(role);
  if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : branch };
}
const ctx = (p: P, branch = p.branch) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch = p.branch) => withTenantContext(app, await ctx(p, branch), fn);
async function paused<R>(table: string, fn: () => Promise<R>) {
  await h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try {
    return await fn();
  } finally {
    await h.admin.query(`alter table ${table} enable always trigger ${table}_guard`);
  }
}

// Waiting work in one tenant; the numbers differ per list so that a mixed-up count cannot pass.
async function seed(t: T, own: P, fh: P, doc: P) {
  const patient = await one(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education,
      marital_status, registered_branch_id, created_by, created_as)
    values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Menu', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis',
      'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [t.tenantId, t.b1, own.staffId]);
  const waba = await one(`insert into waba_accounts (tenant_id, state, onboarding_channel, meta_waba_id, started_by, started_as, command_key)
    values ($1, 'active', 'cloud_api', $2, $3, 'owner', $4) returning id`, [t.tenantId, `${100000 + ++n}`, own.staffId, `menu-waba-${n}`]);
  const number = await one(`insert into wa_numbers (tenant_id, waba_id, phone_number, phone_number_id, display_name, state, registration_pin_enc, pin_dek_ref, added_by, added_as,
      registered_at, command_key) values ($1, $2, $3, $4, 'Klinik Sintetis', 'active', 'v1.1.a.b.c', 'dek:v1', $5, 'owner', now(), $6) returning id`,
    [t.tenantId, waba, `+62812990${1000 + ++n}`, `${200000 + n}`, own.staffId, `menu-wanum-${n}`]);
  // [branch, state, last patient message, last answer] (hours ago)
  const talk: [string | null, string, number | null, number | null][] = [
    [t.b1, "open", 1, null], [t.b1, "open", 1, 2], [t.b2, "open", 3, null], [null, "open", 4, null], // waiting
    [t.b1, "open", 5, 1], [t.b1, "open", null, 1], [t.b1, "closed", 1, null], // answered, never wrote, closed
  ];
  await paused("conversations", async () => {
    for (const [branch, state, inbound, answered] of talk) {
      const c = await one(`insert into conversations (tenant_id, waba_id, wa_number_id, branch_id, contact_wa_id, state, last_inbound_at, window_expires_at, last_outbound_at)
        values ($1, $2, $3, $4, $5, $6, now() - make_interval(hours => $7), now() - make_interval(hours => $7) + interval '24 hours', now() - make_interval(hours => $8)) returning id`,
        [t.tenantId, waba, number, branch, `62813000${1000 + ++n}`, state, inbound, answered]);
      // The list counts a chat as answered by the answer itself (0202), not by last_outbound_at.
      if (answered !== null) await h.admin.query(`insert into messages (tenant_id, conversation_id, direction, sent_via, kind, body_enc, body_dek_ref, status, provider_message_id, sent_at)
        values ($1, $2, 'out', 'business_app', 'text', 'v1.1.a.b.c', 'dek:v1', 'sent', $3, now() - make_interval(hours => $4))`, [t.tenantId, c, `wamid.menu${++n}`, answered]);
      // A reply that failed answers nothing.
      else if (inbound !== null) await h.admin.query(`insert into messages (tenant_id, conversation_id, direction, sent_via, kind, body_enc, body_dek_ref, status, provider_message_id, sent_at)
        values ($1, $2, 'out', 'business_app', 'text', 'v1.1.a.b.c', 'dek:v1', 'failed', $3, now())`, [t.tenantId, c, `wamid.menu${++n}`]);
    }
  });
  // [branch, answered in a chat already]
  for (const [branch, answered] of [[t.b1, false], [t.b1, false], [t.b1, true], [null, false], [t.b2, false], [t.b2, false], [t.b2, false], [t.b2, false]] as [string | null, boolean][])
    await h.admin.query(`insert into leads (tenant_id, branch_id, source, first_response_at, created_by, created_as, command_key) values ($1, $2, 'phone', case when $3 then now() end, $4, 'central_cs', $5)`,
      [t.tenantId, branch, answered, own.staffId, `menu-lead-${++n}`]);
  await paused("followups", async () => {
    for (const [branch, rule, source, queue, state] of [
      [t.b1, "control_due", "consultation_control", "bc", "open"], [t.b1, "control_due", "consultation_control", "bc", "open"], [t.b1, "no_show", "appointment", "cs", "open"],
      [t.b2, "no_show", "appointment", "cs", "open"], [t.b2, "no_show", "appointment", "cs", "open"], [t.b1, "no_show", "appointment", "cs", "dismissed"],
    ]) await h.admin.query(`insert into followups (tenant_id, branch_id, patient_id, rule_code, source_kind, source_id, step, role_queue, original_due_on, due_on, state, outcome, closed_at)
        values ($1, $2, $3, $4, $5, gen_random_uuid(), 'uji', $6, current_date, current_date, $7, case when $7 = 'dismissed' then 'diganti' end, case when $7 = 'dismissed' then now() end)`,
      [t.tenantId, branch, patient, rule, source, queue, state]);
  });
  const v = await as(own, (db) => publish(db, { kind: "service", code: `MENU${++n}` }, {
    name: "Facial Uji", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(fh, (db) => decideApproval(db, v.approvalId!, true));
  const at = (days: number, hour = 10) => new Date(`${wibDay(days)}T${String(hour).padStart(2, "0")}:00:00+07:00`);
  // [branch, start, state, channel, hold in minutes]
  const online: [string, Date, string, string, number | null][] = [
    [t.b1, at(0, 0), "booked", "online", null], [t.b1, at(29, 23), "booked", "online", null], [t.b1, at(3), "held", "online", 60], // waiting, first and last minute of the window
    [t.b2, at(2), "booked", "online", null], // the other branch
    [t.b1, at(-1, 23), "booked", "online", null], [t.b1, at(30, 0), "booked", "online", null], // outside the 30 days
    [t.b1, at(4), "held", "online", -5], [t.b1, at(5), "booked", "phone", null], [t.b1, at(6), "confirmed", "online", null], // hold over, by phone, confirmed
  ];
  await paused("appointments", async () => {
    for (const [branch, start, state, channel, hold] of online)
      await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as,
          state_changed_at) values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz + interval '30 minutes', $7::text, clock_timestamp() + make_interval(mins => $8), $9, $5, 'fo_cashier',
          case when $7 = 'confirmed' then now() end)`,
        [t.tenantId, branch, patient, v.versionId, doc.staffId, start, state, hold, channel]);
  });
  // Daftar Tunggu: [branch, state]: two offered and one waiting at the first, one offered at the other.
  const item = (await h.admin.query(`select item_id from catalog_versions where id = $1`, [v.versionId])).rows[0].item_id as string;
  await paused("waitlist_entries", async () => {
    for (const [branch, state] of [[t.b1, "offered"], [t.b1, "offered"], [t.b1, "waiting"], [t.b2, "offered"]]) {
      const who = await one(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
        values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Tunggu', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [t.tenantId, t.b1, own.staffId]);
      await h.admin.query(`insert into waitlist_entries (tenant_id, branch_id, patient_id, item_id, state, offered_appointment_id, offered_at, command_key, created_by, created_as)
        select $1::uuid, $2::uuid, $3, $4, $5::text, x.id, case when $5 = 'offered' then now() end, $6, $7, 'fo_cashier' from (select 1) o left join lateral (select a.id from appointments a where $5 = 'offered' and a.tenant_id = $1 and a.branch_id = $2
           and not exists (select 1 from waitlist_entries w where w.offered_appointment_id = a.id) order by a.starts_at desc limit 1) x on true`, [t.tenantId, branch, who, item, state, `menu-wait-${++n}`, own.staffId]);
    }
  });
  // Two drafts of Admin Pusat wait for the owner.
  const ap = await person(t, "admin_pusat");
  for (const value of [30, 45]) await as(ap, (db) => changeSetting(db, { key: value === 30 ? "SET-49" : "SET-20", branchId: null, value, reason: "Usulan uji menu" })).catch(() => undefined);
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Menu Sintetis");
  B = await tenant("PT Klinik Lain Sintetis");
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); CS = await person(A, "central_cs"); MGR = await person(A, "manager"); FO = await person(A, "fo_cashier");
  FO2 = await person(A, "fo_cashier", A.b2); BC = await person(A, "bc"); DOC = await person(A, "doctor");
  BOWN = await person(B, "owner"); BCS = await person(B, "central_cs"); BFH = await person(B, "facility_head"); BDOC = await person(B, "doctor");
  await seed(A, OWN, FH, DOC);
});
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

// What the pages show: the same readers the pages call, for the same context.
async function lists(p: P, branch = p.branch): Promise<MenuCounts> {
  const out: MenuCounts = {};
  const wanted = countedFor(p.role);
  if (wanted.includes("persetujuan")) out.persetujuan = (await as(p, (db) => listInbox(db, p.role), branch)).rows.length;
  if (wanted.includes("pesan")) out.pesan = (await as(p, (db) => inboxList(db, "all"), branch)).conversations.filter((c) => c.awaiting_reply).length;
  if (wanted.includes("lead")) out.lead = (await as(p, (db) => leadList(db, "new", "all"), branch)).leads.filter((l) => !l.first_response_at).length;
  if (wanted.includes("tindak-lanjut")) out["tindak-lanjut"] = (await as(p, (db) => followupList(db, "open", "all"), branch)).followups.length;
  if (wanted.includes("permintaan-klinis")) out["permintaan-klinis"] = (await as(p, (db) => listRequests(db, "pending"), branch)).requests.length; // more than 0 in tests/clinical/requests.test.ts
  // the two tabs of the desk; the requests of treatment rooms are counted in tests/treatment/treatment-record.test.ts
  if (wanted.includes("daftar-tunggu")) out["daftar-tunggu"] = ((await as(p, (db) => waitlistList(db, branch ?? A.b2), branch)) as { state: string }[]).filter((w) => w.state === "offered").length;
  if (wanted.includes("permintaan-kontrol")) out["permintaan-kontrol"] = (await as(p, (db) => controlRequests(db, branch ?? A.b2), branch)).requests.length;
  if (wanted.includes("booking-online")) {
    // Without an active branch the page opens on the first by name (Bintaro).
    const cal = await as(p, (db) => calendar(db, branch ?? A.b2, wibDay(0), wibDay(29)), branch);
    out["booking-online"] = onlineQueue(cal.appointments).length;
  }
  return out;
}

describe("counts beside menu items", () => {
  it("are asked only for the sidebar items a role has, and the two lists of the desk under Jadwal", () => {
    expect(countedFor("fo_cashier")).toEqual(["booking-online", "pesan", "permintaan-kontrol", "daftar-tunggu"]);
    expect(countedFor("central_cs")).toEqual(["booking-online", "pesan", "lead", "tindak-lanjut", "permintaan-kontrol", "daftar-tunggu"]);
    expect(countedFor("manager")).toEqual(["persetujuan", "pesan", "lead", "tindak-lanjut"]); // Booking Online Masuk is a tab for the manager
    expect(countedFor("doctor")).toEqual(["permintaan-klinis"]); // decided by the doctor and the facility head, asked by nurse and therapist
    expect([countedFor("nurse"), countedFor("therapist")]).toEqual([[], []]);
    expect(countedFor("marketing")).toEqual([]);
    expect((Object.keys(ROLE_LABEL) as Role[]).filter((r) => countedFor(r).includes("persetujuan")).sort()).toEqual([...INBOX_READERS].sort());
  });

  it("equal the list for the same role and branch", async () => {
    const seen: Record<string, MenuCounts> = {};
    for (const [name, p, branch] of [["OWN", OWN], ["FH", FH], ["CS", CS], ["CS at Kemang", CS, A.b1], ["MGR", MGR], ["FO", FO], ["FO2", FO2], ["BC", BC]] as [string, P, string?][]) {
      const got = await menuCounts(app, await ctx(p, branch ?? p.branch));
      expect(got, name).toEqual(await lists(p, branch ?? p.branch));
      seen[name] = got;
    }
    // The fixture tells the lists and the branches apart, so equal numbers above are not all zero.
    expect(seen.CS).toEqual({ "booking-online": 1, pesan: 4, lead: 7, "tindak-lanjut": 5, "permintaan-kontrol": 0, "daftar-tunggu": 1 });
    expect(seen["CS at Kemang"]).toEqual({ "booking-online": 3, pesan: 4, lead: 3, "tindak-lanjut": 3, "permintaan-kontrol": 0, "daftar-tunggu": 2 });
    expect(seen.FO).toEqual({ "booking-online": 3, pesan: 3, "permintaan-kontrol": 0, "daftar-tunggu": 2 });
    expect(seen.FO2).toEqual({ "booking-online": 1, pesan: 2, "permintaan-kontrol": 0, "daftar-tunggu": 1 });
    expect(seen.BC).toEqual({ pesan: 3, lead: 3, "tindak-lanjut": 2 });
    expect(seen.OWN.persetujuan).toBeGreaterThan(0);
  });

  it("in Semua Cabang the list opens on the first branch where somebody waits, not on an empty first one", async () => {
    const at = (branch?: string) => as(CS, (db) => opensAt(db, "booking-online", branch ?? null), branch);
    expect(await at()).toEqual({ id: A.b2, n: 1 }); // Bintaro, first by name
    const own = (await h.admin.query(`select id from appointments where tenant_id = $1 and branch_id = $2 and channel = 'online'`, [A.tenantId, A.b2])).rows.map((r) => r.id);
    const channel = (to: string) => paused("appointments", () => h.admin.query(`update appointments set channel = $2 where id = any ($1)`, [own, to]));
    await channel("phone");
    try {
      expect(await at()).toEqual({ id: A.b1, n: 3 });
      expect((await menuCounts(app, await ctx(CS)))["booking-online"]).toBe(3);
      expect(await at(A.b2)).toEqual({ id: A.b2, n: 0 }); // a chosen branch stays the chosen one
    } finally { await channel("online"); }
  });

  it("never count another tenant's rows", async () => {
    expect(await menuCounts(app, await ctx(BCS))).toEqual({ "booking-online": 0, pesan: 0, lead: 0, "tindak-lanjut": 0, "permintaan-kontrol": 0, "daftar-tunggu": 0 });
    expect((await menuCounts(app, await ctx(BOWN))).pesan).toBe(0);
    await seed(B, BOWN, BFH, BDOC);
    expect((await menuCounts(app, await ctx(BCS))).pesan).toBe(4);
    expect(await menuCounts(app, await ctx(CS))).toEqual({ "booking-online": 1, pesan: 4, lead: 7, "tindak-lanjut": 5, "permintaan-kontrol": 0, "daftar-tunggu": 1 });
  });

  it("leave out a count that fails, never 0, and keep the others", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fine = async () => 7;
    const broken: Record<CountedPage, (db: pg.ClientBase) => Promise<number>> = {
      persetujuan: fine, "booking-online": fine, "tindak-lanjut": fine, lead: fine, "permintaan-kontrol": fine, "daftar-tunggu": fine, "permintaan-klinis": fine, pesan: async (db) => (await db.query(`select 1 / 0 as n`)).rows[0].n,
    };
    const got = await as(CS, (db) => countMenu(db, { role: "central_cs", branchId: null }, broken));
    expect(got).toEqual({ "booking-online": 7, lead: 7, "tindak-lanjut": 7, "permintaan-kontrol": 7, "daftar-tunggu": 7 });
    expect("pesan" in got).toBe(false);
    // The database itself gone: no count at all, and no rejection that would take the page down.
    const dead = { connect: async () => { throw new Error("no database"); } } as unknown as pg.Pool;
    expect(await menuCounts(dead, await ctx(CS))).toEqual({});
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it("do not wait for a writer that holds the tenant's staff_access lock (HYG-AUDIT-108)", async () => {
    const c = await owner.connect();
    let list: Promise<unknown> | undefined;
    try {
      await c.query("begin");
      await c.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))`, [A.tenantId]);
      const within = (x: Promise<unknown>, ms: number) => Promise.race([x, new Promise((r) => setTimeout(() => r("waits"), ms))]);
      expect(await within(menuCounts(app, await ctx(CS)), 5_000)).toEqual({ "booking-online": 1, pesan: 4, lead: 7, "tindak-lanjut": 5, "permintaan-kontrol": 0, "daftar-tunggu": 1 });
      list = as(CS, (db) => inboxList(db, "all"));
      expect(await within(list, 5_000)).not.toBe("waits"); // since 0365 the list itself neither
      expect((await owner.query(`select prosrc ~ 'staff_access:' as same from pg_proc where proname = 'tenant_actor_lock'`)).rows[0].same).toBe(true); // the lock writers take
    } finally {
      await c.query("rollback");
      c.release();
      await list;
    }
  });
});
