// Hubungi Lagi (0366): Catat Kontak on a lead with the day to reach the person again, the views Hubungi Hari Ini and Terlambat, what takes the
// day away (booking, losing, clearing), who sees the note, and Rekap Hari Ini. Synthetic data (MIG-2); no network (DEC-082).
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { noWork, recapText } from "../../src/app/(app)/lead/rekap/text";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { publish } from "../../src/modules/catalog/catalog";
import { createLead, leadGet, leadList, leadRecap, recordLeadContact, setLeadStage, updateLead } from "../../src/modules/crm/leads/leads";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { decideContact, requestContactClearing } from "../../src/modules/privacy/contacts/contacts";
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
const day = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const lead = async (p: P, name = "Budi Sintetis", source = "phone") => (await as(p, (db) => createLead(db, key(), { source: source as never, contactName: name, branchId: p.branch ?? A.b1 }))).leadId;
const row = async (id: string) => (await h.admin.query(`select stage, contact_next_on::text as next_on, first_response_at from leads where id = $1`, [id])).rows[0];
const contacts = async (id: string) => (await h.admin.query(`select count(*)::int n from lead_contacts where lead_id = $1`, [id])).rows[0].n as number;
// the day passes: the guard lets the date through, only the command checks it
const pass = (id: string, d: number) => h.admin.query(`update leads set contact_next_on = $2 where id = $1`, [id, day(d)]);

let A: T; let B: T;
let OWN: P; let CS: P; let BC: P; let BC2: P; let MGR: P; let MGR2: P; let MKT: P; let AU: P; let FO: P; let DPO: P; let BCS: P;
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 4)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Kontak Sintetis"); B = await tenant("PT Klinik Lain Kontak Sintetis");
  OWN = await person(A, "owner"); CS = await person(A, "central_cs"); BC = await person(A, "bc", A.b1); BC2 = await person(A, "bc", A.b1);
  MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2); MKT = await person(A, "marketing"); AU = await person(A, "auditor"); FO = await person(A, "fo_cashier", A.b1);
  DPO = await person(A, "admin_pusat"); BCS = await person(B, "central_cs");
  await h.admin.query(`insert into staff_duties (tenant_id, staff_id, duty, assigned_by) values ($1, $2, 'data_protection', $3)`, [A.tenantId, DPO.staffId, OWN.staffId]);
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Catat Kontak (0366)", () => {
  it("the first contact of a new lead makes it Dihubungi with its first response; a later one moves the day or takes it away", async () => {
    const id = await lead(CS);
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "tidak_merespons", nextOn: day(1), note: "Tidak diangkat" }));
    expect(await row(id)).toMatchObject({ stage: "contacted", next_on: day(1), first_response_at: expect.any(Date) });
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "minta_dihubungi_lagi", nextOn: day(3) }));
    expect(await row(id)).toMatchObject({ next_on: day(3) });
    const v = (await as(CS, (db) => leadGet(db, id))).lead;
    expect(v.contacts.map((c) => [c.result, c.next_on, c.note])).toEqual([["tidak_merespons", day(1), "Tidak diangkat"], ["minta_dihubungi_lagi", day(3), null]]);
    expect(v.events.map((e) => e.to_stage)).toEqual(["new", "contacted"]); // the second contact changes no stage
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "dijawab" }));
    expect(await row(id)).toMatchObject({ stage: "contacted", next_on: null });
  });

  it("a double submit writes one contact; the same key with other words is refused", async () => {
    const id = await lead(CS); const k = key();
    const first = await as(CS, (db) => recordLeadContact(db, k, id, { result: "tidak_merespons", nextOn: day(1) }));
    const again = await as(CS, (db) => recordLeadContact(db, k, id, { result: "tidak_merespons", nextOn: day(1) }));
    expect([again.contactId, again.replayed, await contacts(id)]).toEqual([first.contactId, true, 1]);
    expect(await why(as(CS, (db) => recordLeadContact(db, k, id, { result: "dijawab" })))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
  });

  it("refuses a missing, past or far day, a wrong result and a note that is too long", async () => {
    const id = await lead(CS);
    const go = (c: object) => why(as(CS, (db) => recordLeadContact(db, key(), id, c as never)));
    for (const c of [{ result: "minta_dihubungi_lagi" }, { result: "tidak_merespons", nextOn: day(-1) }, { result: "tidak_merespons", nextOn: day(91) }, { result: "tidak_merespons", nextOn: "2026-13-40" }])
      expect(await go(c)).toBe("ERR_INVALID_INPUT:contact_next_on");
    expect(await go({ result: "marah" })).toBe("ERR_INVALID_INPUT:contact_result");
    expect(await go({ result: "dijawab", note: "a".repeat(201) })).toBe("ERR_INVALID_INPUT:contact_note");
    expect(await contacts(id)).toBe(0);
  });

  it("a BC only for own and unassigned leads, a manager in the own branch, no other role, no other clinic", async () => {
    const mine = await lead(BC);
    const go = (p: P, id: string) => why(as(p, (db) => recordLeadContact(db, key(), id, { result: "dijawab" })));
    expect(await go(BC2, mine)).toBe("ERR_NOT_FOUND:lead not found");
    expect(await go(MGR2, mine)).toBe("ERR_NOT_FOUND:lead not found");
    expect(await go(BCS, mine)).toBe("ERR_NOT_FOUND:lead not found");
    for (const p of [OWN, MKT, AU, FO]) expect(await go(p, mine)).toMatch(/^ERR_FORBIDDEN/);
    expect(await contacts(mine)).toBe(0);
    expect([await go(BC, mine), await go(MGR, mine)]).toEqual(["ok", "ok"]);
    // the row itself: another clinic and another BC read none, and the note is not granted
    for (const p of [BCS, BC2]) expect((await as(p, (db) => db.query(`select id from lead_contacts where lead_id = $1`, [mine]))).rowCount).toBe(0);
    expect(await why(as(BC, (db) => db.query(`select note from lead_contacts`)))).toBe("raw:42501");
  });

  it("losing takes the day away and closes the door; a reopened lead starts without a day", async () => {
    const id = await lead(CS);
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "tidak_merespons", nextOn: day(1) }));
    await as(CS, (db) => setLeadStage(db, key(), id, { to: "lost", reason: "tidak_merespons" }));
    expect(await row(id)).toMatchObject({ stage: "lost", next_on: null });
    expect(await why(as(CS, (db) => recordLeadContact(db, key(), id, { result: "dijawab" })))).toBe("ERR_VERSION_CONFLICT:contact_stage");
    await as(CS, (db) => setLeadStage(db, key(), id, { to: "new" }));
    expect((await row(id)).next_on).toBeNull();
  });

  it("booking takes the day away", async () => {
    const id = await lead(CS);
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "minta_dihubungi_lagi", nextOn: day(2) }));
    const pt = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-1000000000001', 'Pasien Kontak', '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', $2, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
      [A.tenantId, createHash("sha256").update("kontak").digest("base64url").slice(0, 43), A.b1, FO.staffId])).rows[0].id as string;
    await as(CS, (db) => updateLead(db, id, { action: "match", patientId: pt }));
    const doc = await person(A, "doctor", A.b1); const fh = await person(A, "facility_head", A.b1);
    const f = await as(OWN, (db) => publish(db, { kind: "service", code: "KT-FAC" }, { name: "Facial Kontak", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial",
      prep_min: 10, treatment_min: 30, buffer_min: 10, indications: "Indikasi", consent_template: "Templat persetujuan Facial.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
    if (f.approvalId) await as(fh, (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));
    await h.admin.query(`alter table appointments disable trigger appointments_guard`);
    const apt = (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
      values ($1, $2, $3, $4, $5, now() + interval '2 days', now() + interval '2 days 30 minutes', 'booked', 'phone', $5, 'fo_cashier') returning id`, [A.tenantId, A.b1, pt, f.versionId, doc.staffId])).rows[0].id as string;
    await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
    await as(CS, (db) => setLeadStage(db, key(), id, { to: "booked", appointmentId: apt }));
    expect(await row(id)).toMatchObject({ stage: "booked", next_on: null });
  });

  it("contacts are never changed or deleted", async () => {
    const id = await lead(CS);
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "dijawab", note: "Sudah dijelaskan" }));
    const go = (sql: string) => h.admin.query(sql, [id]).then(() => "ok", (e) => e.code);
    expect([await go(`update lead_contacts set note = null where lead_id = $1`), await go(`update lead_contacts set result = 'dijawab' where lead_id = $1`), await go(`delete from lead_contacts where lead_id = $1`)]).toEqual(["42501", "42501", "42501"]);
  });

  it("clearing a person empties the notes and the day, and a cleared lead is refused", async () => {
    const id = await lead(CS);
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "minta_dihubungi_lagi", nextOn: day(1), note: "Nomor kantor Budi" }));
    const req = await as(CS, (db) => requestContactClearing(db, key(), { kind: "erase", leadId: id, askedAt: new Date(Date.now() - 60_000) }));
    await as(DPO, (db) => decideContact(db, key(), req, { state: "cleared", method: "message_from_number", told: "whatsapp", nothingOpen: true } as never));
    expect(await row(id)).toMatchObject({ stage: "lost", next_on: null });
    expect((await as(OWN, (db) => leadRecap(db))).people.find((x) => x.staff_id === DPO.staffId)?.lost ?? 0).toBe(0); // a clearing is not a lost lead
    expect((await h.admin.query(`select result, note from lead_contacts where lead_id = $1`, [id])).rows).toEqual([{ result: "minta_dihubungi_lagi", note: null }]);
    expect(await why(as(CS, (db) => recordLeadContact(db, key(), id, { result: "dijawab" })))).toBe("ERR_VERSION_CONFLICT:contact_cleared");
  });

  it("the note is hidden like the name: marketing and the auditor read the result without it", async () => {
    const id = await lead(CS);
    await as(CS, (db) => recordLeadContact(db, key(), id, { result: "dijawab", note: "Mau datang bersama adiknya" }));
    for (const p of [OWN, MGR]) expect((await as(p, (db) => leadGet(db, id))).lead.contacts[0].note).toBe("Mau datang bersama adiknya");
    for (const p of [MKT, AU]) {
      const l = (await as(p, (db) => leadGet(db, id))).lead;
      expect([l.contact_name, l.contacts[0]]).toEqual([null, expect.objectContaining({ result: "dijawab", note: null })]);
    }
  });
});

describe("Hubungi Hari Ini and Terlambat", () => {
  it("each lead stands in the view of its day, the oldest day first, and the counts follow the reader", async () => {
    const [today, late, later, ahead] = [await lead(BC, "Hari Ini"), await lead(BC, "Telat Dua"), await lead(BC, "Telat Lima"), await lead(BC, "Besok")];
    for (const id of [today, late, later, ahead]) await as(BC, (db) => recordLeadContact(db, key(), id, { result: "tidak_merespons", nextOn: day(1) }));
    await pass(today, 0); await pass(late, -2); await pass(later, -5);
    const seen = async (p: P, stage: string) => (await as(p, (db) => leadList(db, stage))).leads.map((l) => l.id);
    expect(await seen(BC, "call_today")).toEqual([today]);
    expect(await seen(BC, "call_late")).toEqual([later, late]);
    expect((await as(BC, (db) => leadList(db))).calls).toEqual({ today: 1, late: 2 });
    for (const p of [BC2, MGR2, BCS]) {
      expect((await as(p, (db) => leadList(db))).calls).toEqual({ today: 0, late: 0 });
      expect(await seen(p, "call_late")).toEqual([]);
    }
    const l = (await as(BC, (db) => leadList(db, "call_late"))).leads[0];
    expect(l).toMatchObject({ contact_due: "late", contact_next_on: day(-5), last_contact: { result: "tidak_merespons" } });
  });
});

describe("Rekap Hari Ini", () => {
  it("counts per person: CS and BC their own row, a manager the own branch, the owner all; no name of a lead", async () => {
    const [c, d] = [await person(A, "central_cs"), await person(A, "bc", A.b2)];
    const x = await lead(c, "Rahasia Satu"); const y = await lead(c, "Rahasia Dua");
    await as(c, (db) => recordLeadContact(db, key(), x, { result: "tidak_merespons", nextOn: day(1) }));
    await as(c, (db) => recordLeadContact(db, key(), x, { result: "dijawab" }));
    await as(c, (db) => setLeadStage(db, key(), y, { to: "contacted" }));
    await as(c, (db) => setLeadStage(db, key(), y, { to: "lost", reason: "harga" }));
    const z = await lead(d);
    const mine = await as(c, (db) => leadRecap(db));
    expect(mine.people).toEqual([expect.objectContaining({ staff_id: c.staffId, created: 2, contacted: 2, answered: 1, no_answer: 1, call_again: 0, booked: 0, lost: 1 })]);
    expect((await as(d, (db) => leadRecap(db))).people.map((p) => [p.staff_id, p.created])).toEqual([[d.staffId, 1]]);
    expect((await as(MGR2, (db) => leadRecap(db))).people.map((p) => p.staff_id)).toEqual([d.staffId]);
    expect((await as(MGR, (db) => leadRecap(db))).people.map((p) => p.staff_id)).not.toContain(d.staffId);
    const all = (await as(OWN, (db) => leadRecap(db))).people.map((p) => p.staff_id);
    expect(all).toEqual(expect.arrayContaining([c.staffId, d.staffId]));
    expect((await as(BCS, (db) => leadRecap(db))).people).toEqual([expect.objectContaining({ staff_id: BCS.staffId, created: 0, contacted: 0 })]);
    expect([noWork(mine), noWork(await as(BCS, (db) => leadRecap(db)))]).toEqual([false, true]); // the page then says so instead of nine zeros
    for (const p of [MKT, AU, FO]) expect(await why(as(p, (db) => leadRecap(db)))).toMatch(/^ERR_FORBIDDEN/);
    expect(JSON.stringify(mine) + z).not.toContain("Rahasia");
    expect(recapText(mine, "24 Des 2026")).toContain("Dihubungi: 2\nDijawab: 1\nTidak merespons: 1");
  });

  it("a manager also reads what the own BC did with a lead that has no branch yet; the header names a branch only for a manager", async () => {
    const [b, c] = [await person(A, "bc", A.b2), await person(A, "central_cs")];
    const id = (await as(c, (db) => createLead(db, key(), { source: "phone", contactName: "Tanpa Cabang" }))).leadId;
    await as(b, (db) => recordLeadContact(db, key(), id, { result: "tidak_merespons", nextOn: day(1) }));
    const seen = async (p: P) => (await as(p, (db) => leadRecap(db))).people.map((x) => x.staff_id);
    expect(await seen(MGR2)).toContain(b.staffId);
    expect(await seen(MGR2)).not.toContain(c.staffId);
    expect(await seen(MGR)).not.toContain(b.staffId);
    expect((await as(MGR2, (db) => leadRecap(db))).branch_name).toBe("Bintaro");
    expect((await as({ ...OWN, branch: A.b2 }, (db) => leadRecap(db))).branch_name).toBeNull(); // the counts are of all branches
  });

  it("a lead that was cleared, on request or by time, is nobody's lost lead of the day", async () => {
    const c = await person(A, "central_cs");
    const id = await lead(c);
    const at = new Date();
    // the row and the event a clearing by time leaves (contact_clearing_apply with tidak_merespons)
    await h.admin.query("set session_replication_role = replica");
    try {
      const k = (await h.admin.query(`insert into contact_clearings (tenant_id, kind, lead_id, asked_at, due_at, created_by, created_as, created_at, last_contact_at, state, told_channel, lead_count, conversation_count, message_count, receipt_count, decided_by, decided_as, decided_at)
        values ($1, 'expired', $2, $3, $3::timestamptz + interval '72 hours', $4, 'central_cs', $3, $3::timestamptz - interval '2 years', 'cleared', 'whatsapp', 1, 0, 0, 0, $4, 'central_cs', $3) returning id`, [A.tenantId, id, at, c.staffId])).rows[0].id;
      await h.admin.query(`update leads set stage = 'lost', lost_reason = 'tidak_merespons', lost_at = $2, contact_name_enc = null, contact_name_dek_ref = null, contact_phone = null, clearing_id = $3 where id = $1`, [id, at, k]);
      await h.admin.query(`insert into lead_events (tenant_id, lead_id, kind, from_stage, to_stage, reason, actor_id, actor_role, created_at) values ($1, $2, 'stage_changed', 'new', 'lost', 'tidak_merespons', $3, 'central_cs', $4)`, [A.tenantId, id, c.staffId, at]);
    } finally {
      await h.admin.query("set session_replication_role = origin");
    }
    expect((await as(c, (db) => leadRecap(db))).people).toEqual([expect.objectContaining({ created: 1, lost: 0 })]);
  });
});
