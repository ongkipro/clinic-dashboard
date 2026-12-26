// Leads that are found, given on, corrected and asked for by name (0577; AU-growth-vendor-3, 5, 6, 13): the treatment of the price list, Ubah nama atau nomor,
// Berikan and Ambil Alih, the search by name or number and the pages, and the notice when nobody contacted a new lead in time. Synthetic data; no network.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { publish } from "../../src/modules/catalog/catalog";
import { correctLead, createLead, LEAD_PAGE, leadGet, leadList, leadPage, type NewLead, recordLeadContact, setLeadStage, updateLead } from "../../src/modules/crm/leads/leads";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { runLeadWaitingScan } from "../../src/modules/crm/leads/scan";
import { openCount } from "../../src/modules/notifications/notifications";
import { countMenu } from "../../src/components/shell/counts";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  return { tenantId, b1: await br("LD1", "Kemang"), b2: await br("LD2", "Bintaro") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`lead${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Lead ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const lead = async (p: P, name = "Budi Sintetis", more: Partial<NewLead> = {}) => (await as(p, (db) => createLead(db, key(), { source: "phone", contactName: name, branchId: p.branch ?? A.b1, ...more }))).leadId;
const events = async (id: string) => (await h.admin.query(`select kind from lead_events where lead_id = $1 order by created_at, id`, [id])).rows.map((r) => r.kind as string);
const notices = async (id: string, type: string) => (await h.admin.query(`select recipient_role as role, recipient_staff_id as staff, settled_at is not null as over from notifications where subject_id = $1 and type = $2 order by recipient_role nulls first, created_at`, [id, type])).rows;
const names = async (p: P, search: string) => (await as(p, (db) => leadPage(db, { search }))).leads.map((l) => l.contact_name).sort();
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const service = async (t: P, fh: P, code: string, name: string) => {
  const v = await as(t, (db) => publish(db, { kind: "service", code }, { name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 0, treatment_min: 30,
    buffer_min: 0, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
  if (v.approvalId) await as(fh, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
  return v.itemId;
};

let A: T; let B: T;
let OWN: P; let FH: P; let CS: P; let CS2: P; let BC: P; let BC2: P; let MGR: P; let MGR2: P; let MKT: P; let AU: P; let FO: P; let BCS: P;
let PEEL: string; let OTHER: string; let SERUM: string;
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 4)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Cari Sintetis"); B = await tenant("PT Klinik Lain Cari Sintetis");
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); CS = await person(A, "central_cs"); CS2 = await person(A, "central_cs"); BC = await person(A, "bc", A.b1); BC2 = await person(A, "bc", A.b1);
  MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2); MKT = await person(A, "marketing"); AU = await person(A, "auditor"); FO = await person(A, "fo_cashier", A.b1);
  BCS = await person(B, "central_cs");
  PEEL = await service(OWN, FH, "LW-PEEL", "Peeling Uji");
  OTHER = await service(await person(B, "owner"), await person(B, "facility_head", B.b1), "LW-LAIN", "Peeling Lain");
  SERUM = (await as(OWN, (db) => publish(db, { kind: "product", code: "LW-SRM" }, { name: "Serum Uji", tax_category: "non_object", tax_basis: "Barang", normal_price: 250_000 } as never, "Produk"))).itemId;
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("the treatment a lead asks for", () => {
  it("is a service of this clinic's price list, chosen when the lead is written down or later; the second press writes no second line", async () => {
    const id = await lead(CS, "Rani Uji", { wantedItemId: PEEL });
    expect((await as(BC, (db) => leadGet(db, id))).lead).toMatchObject({ wanted_item_id: PEEL, wanted_name: "Peeling Uji" });
    await as(CS, (db) => updateLead(db, id, { action: "wanted", itemId: null }));
    for (let i = 0; i < 2; i++) await as(BC, (db) => updateLead(db, id, { action: "wanted", itemId: PEEL }));
    expect(await events(id)).toEqual(["created", "wanted_changed", "wanted_changed"]);
    for (const itemId of [OTHER, SERUM, key()]) {
      expect(await why(as(CS, (db) => updateLead(db, id, { action: "wanted", itemId })))).toBe("ERR_NOT_FOUND:service not found");
      expect(await why(lead(CS, "Tidak Jadi", { wantedItemId: itemId }))).toBe("ERR_NOT_FOUND:service not found");
    }
  });
  it("is not told to the roles that read leads without names, and a wrong role or clinic writes nothing", async () => {
    const id = await lead(CS, "Sinta Uji", { wantedItemId: PEEL });
    for (const p of [MKT, AU]) {
      const l = (await as(p, (db) => leadGet(db, id))).lead;
      expect([l.wanted_item_id, l.wanted_name, l.contact_name]).toEqual([null, null, null]);
    }
    for (const p of [OWN, MKT, AU, FO]) expect(await why(as(p, (db) => updateLead(db, id, { action: "wanted", itemId: null })))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [MGR2, BCS]) expect(await why(as(p, (db) => updateLead(db, id, { action: "wanted", itemId: null })))).toBe("ERR_NOT_FOUND:lead not found");
  });
});

describe("Ubah nama atau nomor", () => {
  it("corrects both, once; a number of another open lead is refused unless it is another person", async () => {
    await lead(CS, "Pemilik Nomor", { contactPhone: "+6281211110001" });
    const id = await lead(CS, "Nma Salah", { contactPhone: "+6281211110002" });
    const fix = (phone: string | null, onePerNumber = true, p = CS) => as(p, (db) => correctLead(db, id, { name: "Nama Benar", phone, onePerNumber }));
    for (let i = 0; i < 2; i++) await fix("+6281211110003");
    expect((await as(CS, (db) => leadGet(db, id))).lead).toMatchObject({ contact_name: "Nama Benar", contact_phone: "+6281211110003" });
    expect(await events(id)).toEqual(["created", "contact_changed"]);
    expect(await why(fix("+6281211110001"))).toBe("ERR_VERSION_CONFLICT:open_lead_same_number");
    expect((await as(CS, (db) => leadGet(db, id))).lead.contact_phone).toBe("+6281211110003");
    await fix("+6281211110001", false);
    expect((await as(CS, (db) => leadGet(db, id))).lead.contact_phone).toBe("+6281211110001");
    for (const p of [MGR2, BCS]) expect(await why(fix(null, true, p))).toBe("ERR_NOT_FOUND:lead not found");
    expect(await why(fix(null, true, MKT))).toMatch(/^ERR_FORBIDDEN/);
    await as(CS, (db) => setLeadStage(db, key(), id, { to: "lost", reason: "harga" }));
    expect(await why(fix("+6281211110009"))).toBe("ERR_VERSION_CONFLICT:lead_closed");
  });
  it("two people who correct to one number at once: one is told", async () => {
    const [a, b] = [await lead(CS, "Kembar Satu"), await lead(CS, "Kembar Dua")];
    const got = await Promise.all([a, b].map((id, i) => why(as(i ? CS2 : CS, (db) => correctLead(db, id, { name: `Kembar ${i}`, phone: "+6281211117777", onePerNumber: true })))));
    expect(got.sort()).toEqual(["ERR_VERSION_CONFLICT:open_lead_same_number", "ok"]);
  });
});

describe("a lead given to a colleague", () => {
  it("the manager gives it, the colleague is told once; Central CS takes over a held lead; a BC only for herself", async () => {
    const id = await lead(CS, "Dititip Uji");
    for (let i = 0; i < 2; i++) await as(MGR, (db) => updateLead(db, id, { action: "assign", staffId: BC.staffId }));
    expect(await notices(id, "lead_given")).toEqual([{ role: null, staff: BC.staffId, over: false }]);
    expect(await events(id)).toEqual(["created", "assigned"]);
    expect(await why(as(BC2, (db) => leadGet(db, id)))).toBe("ERR_NOT_FOUND:lead not found");
    expect(await why(as(BC, (db) => updateLead(db, id, { action: "assign", staffId: BC2.staffId })))).toMatch(/^ERR_FORBIDDEN/);
    for (const staffId of [FO.staffId, MGR2.staffId, BCS.staffId]) expect(await why(as(MGR, (db) => updateLead(db, id, { action: "assign", staffId })))).toBe("ERR_NOT_FOUND:staff not found");
    await as(CS2, (db) => updateLead(db, id, { action: "assign", staffId: CS2.staffId }));
    expect((await as(CS, (db) => leadGet(db, id))).lead.assignee_staff_id).toBe(CS2.staffId);
    expect(await notices(id, "lead_given")).toEqual([{ role: null, staff: BC.staffId, over: true }]);
  });
});

describe("the list", () => {
  it("is found by name or number in every stage, for the roles that see both and only their own leads", async () => {
    const id = await lead(CS, "Zulaikha Carian", { contactPhone: "+6281355550123" });
    await as(CS, (db) => setLeadStage(db, key(), id, { to: "lost", reason: "lokasi" }));
    await lead(MGR2, "Zulaikha Bintaro", { contactPhone: "+6281355550456" });
    expect(await names(CS, "zulaikha")).toEqual(["Zulaikha Bintaro", "Zulaikha Carian"]);
    expect(await names(CS, "0813-5555-0123")).toEqual(["Zulaikha Carian"]);
    expect(await names(MGR, "zulaikha")).toEqual(["Zulaikha Carian"]);
    expect(await names(OWN, "5550")).toEqual(["Zulaikha Bintaro", "Zulaikha Carian"]);
    expect(await names(BCS, "zulaikha")).toEqual([]);
    expect(await names(CS, "zul%")).toEqual([]);
    for (const p of [MKT, AU]) {
      expect(await why(names(p, "zulaikha"))).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(names(p, "5550"))).toMatch(/^ERR_FORBIDDEN/); // else a number would tell whose lead it is
    }
    expect(await why(names(FO, "zulaikha"))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("the sealed names are handed out to nobody who may not search, also when asked for directly", async () => {
    const direct = (p: P) => as(p, async (db) => (await db.query(`select id from lead_contact_names()`)).rows.length);
    expect(await direct(CS)).toBeGreaterThan(0);
    for (const p of [MKT, AU, FO]) expect(await direct(p).then((c) => `read:${c}`, (e) => String(e.message)), p.role).toMatch(/^ERR_FORBIDDEN/);
  });
  it("comes in pages without a gap or a double, who waits longest for an answer first", async () => {
    const ids: string[] = [];
    for (let i = 0; i < LEAD_PAGE + 3; i++) ids.push(await lead(BCS, `Halaman ${i}`, { branchId: B.b1 }));
    await h.admin.query(`alter table leads disable trigger leads_guard`);
    await h.admin.query(`update leads set created_at = created_at - interval '3 hours' where id = $1`, [ids[5]]);
    await h.admin.query(`update leads set created_at = created_at - interval '2 hours' where id = $1`, [ids[1]]);
    await h.admin.query(`alter table leads enable always trigger leads_guard`);
    const [one, two] = [await as(BCS, (db) => leadPage(db, {})), await as(BCS, (db) => leadPage(db, { page: 2 }))];
    expect([one.total, one.leads.length, two.leads.length]).toEqual([LEAD_PAGE + 3, LEAD_PAGE, 3]);
    expect(one.leads.slice(0, 3).map((l) => l.id)).toEqual([ids[5], ids[1], ids.at(-1)]);
    expect(new Set([...one.leads, ...two.leads].map((l) => l.id)).size).toBe(LEAD_PAGE + 3);
    expect((await as(BCS, (db) => leadList(db))).leads).toHaveLength(LEAD_PAGE + 3);
    // the two past the minutes of SET-20: what the homes and the notice count
    const late = await as(BCS, (db) => leadPage(db, { stage: "late", branch: B.b1 }));
    expect([one.late, late.late, late.total, late.leads.map((l) => l.id)]).toEqual([2, 2, 2, [ids[5], ids[1]]]);
    expect((await as(BCS, (db) => leadPage(db, { stage: "late", branch: B.b2 }))).total).toBe(0);
    expect((await as(BCS, (db) => countMenu(db, { role: "central_cs", branchId: null }))).lead).toBe(LEAD_PAGE + 3);
  });
});

describe("a new lead nobody contacted", () => {
  it("is told once after the minutes of SET-20, to its holder or to Central CS and the manager of the branch; the first contact ends it", async () => {
    const free = await lead(CS, "Belum Dihubungi"), held = await lead(BC, "Dipegang BC"), done = await lead(CS, "Sudah Dihubungi");
    await as(CS, (db) => recordLeadContact(db, key(), done, { result: "dijawab" }));
    const count = await as(CS, openCount);
    await runLeadWaitingScan(app, later(14));
    expect(await notices(free, "lead_waiting")).toEqual([]);
    await runLeadWaitingScan(app, later(16));
    await runLeadWaitingScan(app, later(21));
    expect(await notices(free, "lead_waiting")).toEqual([{ role: "central_cs", staff: null, over: false }, { role: "manager", staff: null, over: false }]);
    expect(await notices(held, "lead_waiting")).toEqual([{ role: null, staff: BC.staffId, over: false }]);
    expect(await notices(done, "lead_waiting")).toEqual([]);
    expect(await as(CS, openCount)).toBeGreaterThan(count);
    await as(CS, (db) => recordLeadContact(db, key(), free, { result: "tidak_merespons" }));
    expect((await notices(free, "lead_waiting")).every((x) => x.over)).toBe(true);
    expect(await why(as(CS, (db) => db.query(`select lead_waiting_scan_tenant($1)`, [A.tenantId])))).toBe("raw:42501");
  });
});
