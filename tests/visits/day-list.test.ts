// FW-2 (DR-3, 0448): Daftar Cadangan, the paper list of the day for when internet or power fails. On PostgreSQL through the page's own loader and the
// rendered page (only the request layer is replaced): who stands on it, what is written for a patient nobody asked, the five roles, the branch, the two
// days, another clinic, and one audit row per opening. Synthetic data (MIG-2).
import type pg from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { patientMedicines } from "../../src/modules/clinical/intake/medicines";
import { activeContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { dayList } from "../../src/modules/visits/day-list";
import { arrivalFacts, closingOpen, today, visitsUndone } from "../../src/modules/visits/visits";
import { examQueue } from "../../src/modules/clinical/exam/exam";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
const io = vi.hoisted(() => ({ pool: null as unknown, active: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({ push: () => {} }), usePathname: () => "/daftar-cadangan" }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: io.active }) }));
const { default: Page } = await import("../../src/app/(app)/daftar-cadangan/page");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "admin_pusat", "auditor"];
const TZ = "Asia/Makassar"; // WITA, so a day of Jakarta would show
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Cadangan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, TZ])).rows[0].id as string;
  return { tenantId, b1: await br("DC1"), b2: await br("DC2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`cadangan${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Cadangan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const day = (plus: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(Date.now() + plus * 86_400_000));
const patient = async (t: T, name: string) => (await h.admin.query(
  `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
   values ($1, $4, $2, '1990-05-07', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3, (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`,
  [t.tenantId, name, t.b1, `RM-${700000 + ++n}`])).rows[0].id as string;
const walkIn = async (t: T, pt: string, branch: string, purpose: string | null = null) => (await h.admin.query(
  `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, purpose) values ($1, $2, $3, 'walk_in', (select id from staff where tenant_id = $1 limit 1), $4) returning id`, [t.tenantId, branch, pt, purpose])).rows[0].id as string;
async function booked(t: T, branch: string, pt: string, version: string, by: P, d: string, at: string) {
  const starts = new Date(`${d}T${at}:00+08:00`);
  await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier')`, [t.tenantId, branch, pt, version, by.staffId, starts, new Date(starts.getTime() + 1_800_000)]);
}
async function facial(own: P) {
  return (await as(own, (db) => publish(db, { kind: "service", code: "CADANGAN" }, {
    name: "Facial Cadangan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"))).versionId;
}
const openings = async (t: T) => (await h.admin.query(`select acting_role, staff_id, branch_id, object_id from audit_events where tenant_id = $1 and action = 'clinical_read' and object_kind = 'branch' and reason_code = 'day_list_viewed'`, [t.tenantId])).rows;
async function page(p: P, hari?: string) {
  io.active = await activeContext(app, p.acc, { tenantId: p.tenantId, role: p.role, branchId: p.branch ?? null });
  const el = Page({ searchParams: Promise.resolve(hari ? { hari } : {}) }) as unknown as { props: { children: { props: { children: { type: (x: unknown) => Promise<React.ReactElement>; props: unknown } } } } };
  const body = el.props.children.props.children;
  return renderToStaticMarkup(await body.type(body.props));
}
const row = (html: string, name: string) => html.split("<tr>").find((r) => r.includes(name))?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

let A: T; let B: T;
const who = {} as Record<"own" | "mgr" | "fo" | "bc" | "ro" | "doc" | "nurse" | "ther" | "ph" | "fh" | "doc2" | "bdoc" | "bown", P>;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant(); B = await tenant();
  const roles = { own: "owner", mgr: "manager", fo: "fo_cashier", bc: "bc", ro: "records_officer", doc: "doctor", nurse: "nurse", ther: "therapist", ph: "pharmacist", fh: "facility_head" } as const;
  for (const [k, r] of Object.entries(roles)) who[k as keyof typeof who] = await person(A, r);
  who.doc2 = await person(A, "doctor", A.b2); who.bdoc = await person(B, "doctor"); who.bown = await person(B, "owner");
  const v = await facial(who.own), vb = await facial(who.bown);
  const allergic = await patient(A, "Pasien Alergi");
  const { intakeId } = await as(who.bc, async (db) => openIntake(db, key(), await walkIn(A, allergic, A.b1, "kontrol")));
  await as(who.bc, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol", facts: [{ kind: "allergy", value: "Penisilin" }, { kind: "medication", value: "Isotretinoin 10 mg" }] }));
  await as(who.bc, (db) => sendIntake(db, key(), intakeId));
  const none = await patient(A, "Pasien Tanpa Alergi");
  const { intakeId: i2 } = await as(who.bc, async (db) => openIntake(db, key(), await walkIn(A, none, A.b1)));
  await as(who.bc, (db) => saveIntake(db, key(), i2, { complaint: "Kontrol", facts: [{ kind: "allergy", value: "Tidak ada alergi" }] }));
  await as(who.bc, (db) => sendIntake(db, key(), i2));
  await booked(A, A.b1, await patient(A, "Pasien Pagi Ini"), v, who.doc, day(0), "00:20"); // still yesterday in Jakarta
  await booked(A, A.b1, allergic, v, who.doc, day(1), "10:00");
  await booked(A, A.b1, await patient(A, "Pasien Lusa"), v, who.doc, day(2), "00:20");
  await booked(A, A.b2, await patient(A, "Pasien Cabang Dua"), v, who.doc2, day(0), "11:00");
  await booked(B, B.b1, await patient(B, "Pasien Klinik Lain"), vb, who.bdoc, day(0), "11:00");
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Daftar Cadangan", () => {
  it("prints the branch's patients of today with time, number, birth date, allergy, medicines, service and performer", async () => {
    const html = await page(who.nurse);
    expect(html).toContain("jam dalam WITA");
    expect(row(html, "Pasien Pagi Ini")).toMatch(/^.*00\.20 Pasien Pagi Ini RM-\d+ Lahir 7 Mei 1990 Belum ditanyakan\. Tanyakan dulu\. .*belum tercatat\. Tanyakan ke pasien\. Facial Cadangan Staf Cadangan/);
    expect(row(html, "Pasien Alergi")).toMatch(/Penisilin Isotretinoin 10 mg .* Datang tanpa janji: Kontrol/);
    expect(html).toContain("<strong>Penisilin</strong>");
    expect(row(html, "Pasien Tanpa Alergi")).toMatch(/Tidak ada alergi /);
    expect(html).not.toMatch(/Pasien Lusa|Pasien Cabang Dua|Pasien Klinik Lain/);
  });

  it("tomorrow: who is booked, with what was said today; a day without patients says so", async () => {
    const html = await page(who.doc, "besok");
    expect(row(html, "Pasien Alergi")).toMatch(/10\.00 Pasien Alergi .*Penisilin Isotretinoin 10 mg .*Facial Cadangan/);
    expect(html).not.toMatch(/Pasien Pagi Ini|Pasien Lusa/);
    expect(await page(who.doc2, "besok")).toContain("Belum ada pasien besok di DC2.");
  });

  it("the five roles that read allergies and medicines; the others are refused by the page and by the database, and nothing is logged as read", async () => {
    const before = (await openings(A)).length;
    for (const p of [who.own, who.mgr, who.fo, who.bc, who.ro]) {
      expect(await code(as(p, (db) => dayList(db, A.b1, day(0)))), p.role).toBe("ERR_FORBIDDEN");
      expect(await page(p), p.role).not.toMatch(/Pasien Alergi|Penisilin/);
    }
    expect(await openings(A)).toHaveLength(before);
    for (const p of [who.doc, who.nurse, who.ther, who.ph, who.fh]) expect((await as(p, (db) => dayList(db, A.b1, day(0)))).rows, p.role).toHaveLength(3);
  });

  it("another branch and another clinic are not found; only today and tomorrow", async () => {
    expect(await code(as(who.nurse, (db) => dayList(db, A.b2, day(0))))).toBe("ERR_NOT_FOUND");
    expect(await code(as(who.bdoc, (db) => dayList(db, A.b1, day(0))))).toBe("ERR_NOT_FOUND");
    expect((await as(who.bdoc, (db) => dayList(db, B.b1, day(0)))).rows.map((r) => r.patient_name)).toEqual(["Pasien Klinik Lain"]);
    for (const d of [-1, 2]) expect(await code(as(who.doc, (db) => dayList(db, A.b1, day(d)))), String(d)).toBe("ERR_INVALID_INPUT");
  });

  it("every opening is one row in the audit log with who, role and branch", async () => {
    const before = (await openings(A)).length;
    await page(who.ph);
    await page(who.ph, "besok");
    const rows = await openings(A);
    expect(rows).toHaveLength(before + 2);
    expect(rows.at(-1)).toEqual({ acting_role: "pharmacist", staff_id: who.ph.staffId, branch_id: A.b1, object_id: A.b1 });
  });

  it("the same medicines as on the sheet of the open visit", async () => {
    const list = await as(who.doc, (db) => dayList(db, A.b1, day(0)));
    const p = (await h.admin.query(`select id from patients where tenant_id = $1 and full_name = 'Pasien Alergi'`, [A.tenantId])).rows[0].id as string;
    expect(list.rows.find((r) => r.patient_name === "Pasien Alergi")!.medicines).toEqual(await as(who.doc, (db) => patientMedicines(db, p)));
  });
});

// RAM-09 (0673): the lists of today read a range of time; what "today" is stays the day of the branch, to the minute, two hours ahead of Jakarta.
describe("the edges of the day", () => {
  it.each(["Asia/Jayapura", "Asia/Jakarta"])("closed yesterday 23.59 is not of today, today 00.00 is; an open visit of yesterday stays on Hari Ini only (%s)", async (tz) => {
    const t = await tenant();
    await h.admin.query(`update branches set timezone = $2 where id = $1`, [t.b1, tz]);
    const mgr = await person(t, "manager"), doc = await person(t, "doctor"), bc = await person(t, "bc");
    const at = async (name: string, inAt: string, outAt: string | null) => {
      const pt = await patient(t, name);
      const clock = `((now() at time zone '${tz}')::date::timestamp`; // midnight of the branch
      const id = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, ${clock} + $5::interval) at time zone '${tz}') returning id`,
        [t.tenantId, t.b1, pt, mgr.staffId, inAt])).rows[0].id as string;
      if (outAt) await h.admin.query(`update visits set closed_at = ${clock} + $2::interval) at time zone '${tz}', closed_by = checked_in_by where id = $1`, [id, outAt]);
      return id;
    };
    const old = await at("Tutup Kemarin", "-3 hours", "-1 second"), edge = await at("Tutup Awal Hari", "-3 hours", "0"), open = await at("Buka Kemarin", "-3 hours", null), now = await at("Datang Awal Hari", "0", null);
    const name = (id: string) => ({ [old]: "old", [edge]: "edge", [open]: "open", [now]: "now" })[id];
    const names = (ids: string[]) => ids.map(name).sort();
    expect(names((await as(mgr, (db) => today(db, t.b1))).visits.map((v) => v.id))).toEqual(["edge", "now", "open"]);
    expect(names(Object.keys((await as(mgr, (db) => arrivalFacts(db, t.b1))).visits))).toEqual(["edge", "now", "open"]);
    expect(names((await as(doc, (db) => examQueue(db, t.b1))).visits.map((v) => v.id))).toEqual(["edge", "now"]);
    expect(names((await as(bc, (db) => db.query(`select pendampingan_visits($1) as r`, [t.b1]))).rows[0].r.visits.map((v: { id: string }) => v.id))).toEqual(["edge", "now"]);
  });
  it("visits_undone is the old loop in one read: the same visits, for the readers of Hari Ini at their branch", async () => {
    const t = await tenant();
    const own = await person(t, "owner"), fo = await person(t, "fo_cashier"), fo2 = await person(t, "fo_cashier", t.b2), doc = await person(t, "doctor"), fh = await person(t, "facility_head");
    const v = await as(own, (db) => publish(db, { kind: "service", code: "BELUM" }, { name: "Facial Belum", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 0, treatment_min: 30,
      buffer_min: 0, indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
    if (v.approvalId) await as(fh, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    const visits: string[] = [];
    for (const paid of [true, true, false]) {
      const pt = await patient(t, `Belum ${n}`), visit = await walkIn(t, pt, t.b1);
      visits.push(visit);
      if (!paid) continue;
      const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId: pt, visitId: visit }));
      await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: v.itemId, quantity: 1 }]));
      await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 100_000, cashTendered: 100_000 }]));
    }
    // paid and nothing owed: asked, and answered with nothing
    const plain = await walkIn(t, await patient(t, "Tanpa Sisa"), t.b1);
    await h.admin.query(`update visits set payment = 'done' where id = $1`, [plain]);
    const loop = await as(fo, async (db) => {
      const out: string[] = [];
      for (const x of (await today(db, t.b1)).visits) if (!x.closedAt && x.payment === "done" && x.treatment === "not_started" && (await closingOpen(db, x.id)).undone.length > 0) out.push(x.id);
      return out;
    });
    expect(loop.sort()).toEqual(visits.slice(0, 2).sort()); // the old loop finds the two that were paid
    expect((await as(fo, (db) => visitsUndone(db, t.b1))).sort()).toEqual(loop);
    expect(await code(as(doc, (db) => visitsUndone(db, t.b1)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(fo2, (db) => visitsUndone(db, t.b1)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(who.bown, (db) => visitsUndone(db, t.b1)))).toBe("ERR_NOT_FOUND");
  });
});
