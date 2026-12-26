// FF-6 (PR-49, PR-69, UX-29; 0545): the wishes of a patient, Catat Kontak, Riwayat hubungan by role, and the reminder that follows her choice.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { book } from "../../src/modules/scheduling/booking/booking";
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { aboutPatients, addContact, callbacks, type ContactInput, patientHistory, patientWishes, setPatientWishes, type WishInput } from "../../src/modules/patients/contact/contact";
import { lastText, wishParts } from "../../src/modules/patients/contact/words";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { nextAppointments } from "../../src/modules/patients/contact/next";
import { copyLines, type CopyData } from "../../src/modules/clinical/records/records";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kontak Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`kontak${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Tunggu ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  for (const b of branches) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: branches[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch?: string) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch ?? p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? [e.code, (e as { reason?: string }).reason].filter(Boolean).join(":") : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const TZ = "Asia/Jakarta";
const day = (k: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(Date.now() + k * 86_400_000));
const plus = (d: string, k: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
const monday = (d: string) => plus(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
async function patient(t: T, name = "Pasien Tunggu"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, t.b1, name])).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let FH: P; let FO: P; let FO2: P; let MGR: P; let BC: P; let ROF: P; let CS: P; let FIN: P; let NUR: P; let NUR2: P; let BFO: P;
let facial: string; let item: string;
async function service(sku: string, f: Record<string, unknown>) {
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: sku }, {
    name: `Layanan ${sku}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", booking_dp_enabled: true, booking_dp_amount: 200_000,
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan", eligibility: [{ role: "nurse", mode: "performs" }], resources: [{ kind: "room", code: "treatment" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}
const count = async (sql: string, ...p: unknown[]) => Number((await h.admin.query(`select count(*) as n from ${sql}`, p)).rows[0].n);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  CS = await person(A, "central_cs"); FIN = await person(A, "finance"); NUR = await person(A, "nurse", A.b1); NUR2 = await person(A, "nurse", A.b2);
  BFO = await person(B, "fo_cashier", B.b1); MGR = await person(A, "manager", A.b1); BC = await person(A, "bc", A.b1); ROF = await person(A, "records_officer", A.b1);
  const all = [0, 1, 2, 3, 4, 5, 6];
  const f = await service("FACIAL", {});
  facial = f.versionId; item = f.itemId;
  const t0 = monday(day(0));
  for (const [b, who] of [[A.b1, NUR], [A.b2, NUR2]] as const) {
    await as(OWN, (db) => setHours(db, b, all.map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
    await as(OWN, (db) => upsertRoom(db, b, { name: "Ruang B", kind: "treatment" }));
    await as(OWN, (db) => setServices(db, b, [f.itemId]));
    for (const w of [t0, plus(t0, 7)]) await as(OWN, (db) => setWeek(db, b, w, [who.staffId], all.map((i) => plus(w, i)).filter((d) => d >= day(0)).map((d): ShiftRow => ({ staffId: who.staffId, date: d, starts: "00:00", ends: "24:00", kind: "work" }))));
  }
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const plain: WishInput = { staffId: null, closedRoom: false, noCalls: false, reminder: "whatsapp", special: false, note: null };
const set = (p: P, pt: string, seen: string | null, w: Partial<WishInput>, k = key(), branch = A.b1) => as(p, (db) => setPatientWishes(db, k, pt, branch, seen, { ...plain, ...w }));
const wishOf = async (pt: string, p = FO) => (await as(p, (db) => patientWishes(db, [pt])))[pt];
const say = (p: P, pt: string, c: Partial<ContactInput>, k = key(), branch = A.b1) => as(p, (db) => addContact(db, k, pt, branch, { channel: "phone", result: "dijawab", nextOn: null, note: null, ...c }));
const at = (d: string, hm: string) => new Date(`${d}T${hm}:00+07:00`);

describe("Catatan Layanan", () => {
  it("is saved once, changed only from what was seen, and every version stays", async () => {
    const pt = await patient(A, "Pasien Catatan"), k = key();
    expect(await wishOf(pt)).toBeUndefined();
    for (let i = 0; i < 2; i++) await set(FO, pt, null, { staffId: NUR.staffId, closedRoom: true, noCalls: true, note: "Suka teh tanpa gula" }, k); // a double press
    expect(await count("patient_service_wishes where patient_id = $1", pt)).toBe(1);
    const w = await wishOf(pt, NUR);
    expect(wishParts(w)).toEqual([`Biasanya dengan ${w.staff}`, "Minta ruang tertutup", "Jangan ditelepon", "Suka teh tanpa gula"]);
    expect(wishParts(w, { calls: false })).toHaveLength(3); // the room needs no word about calls
    expect(await why(set(CS, pt, null, {}))).toBe("ERR_VERSION_CONFLICT:wishes_changed");
    await set(CS, pt, w.id, { reminder: "none" });
    expect(await wishOf(pt)).toMatchObject({ reminder: "none", closed_room: false, note: null });
    expect(await count("patient_service_wishes where patient_id = $1", pt)).toBe(2);
    await expect(h.admin.query(`delete from patient_service_wishes where patient_id = $1`, [pt])).rejects.toThrow();
  });
  it("Tamu khusus is for the manager and the owner; what contradicts itself, is too long or names somebody of another branch is refused", async () => {
    const pt = await patient(A, "Pasien Khusus");
    expect(await why(set(FO, pt, null, { special: true }))).toBe("ERR_FORBIDDEN:special_guest");
    await set(MGR, pt, null, { special: true });
    const w = await wishOf(pt);
    expect(await why(set(FO, pt, w.id, { special: false }))).toBe("ERR_FORBIDDEN:special_guest");
    await set(FO, pt, w.id, { special: true, closedRoom: true }); // the desk writes the rest and leaves the mark
    const now = (await wishOf(pt)).id;
    expect(await why(set(FO, pt, now, { special: true, noCalls: true, reminder: "phone" }))).toBe("ERR_INVALID_INPUT:call_or_not");
    expect(await why(set(FO, pt, now, { special: true, note: "x".repeat(141) }))).toBe("ERR_INVALID_INPUT:wishes");
    expect(await why(set(FO, pt, now, { special: true, staffId: NUR2.staffId }))).toBe("ERR_NOT_FOUND:person not found");
    for (const p of [FIN, NUR]) expect(await why(set(p, pt, now, { special: true }))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(FIN, (db) => patientWishes(db, [pt])))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("another clinic reads and writes nothing", async () => {
    const pt = await patient(A, "Pasien Klinik Lain");
    await set(FO, pt, null, { closedRoom: true });
    await say(FO, pt, {});
    expect(await as(BFO, (db) => aboutPatients(db, [pt]))).toEqual({ wish: {}, last: {} });
    expect(await why(as(BFO, (db) => setPatientWishes(db, key(), pt, B.b1, null, plain)))).toBe("ERR_NOT_FOUND:patient not found");
    expect(await why(as(BFO, (db) => addContact(db, key(), pt, B.b1, { channel: "phone", result: "dijawab", nextOn: null, note: null })))).toBe("ERR_NOT_FOUND:patient not found");
    expect(await why(as(BFO, (db) => patientHistory(db, pt)))).toBe("ERR_NOT_FOUND:patient not found");
    expect(await as(BFO, (db) => nextAppointments(db, pt))).toEqual([]);
  });
  it("after a merge the newest wishes of both count, and both histories are one", async () => {
    const [keep, dup] = [await patient(A, "Pasien Utama"), await patient(A, "Pasien Ganda")];
    await set(FO, keep, null, { closedRoom: true });
    await set(FO, dup, null, { reminder: "phone", note: "Jawab setelah jam lima" });
    await say(FO, dup, { note: "Tanya jadwal" });
    await as(ROF, (db) => mergePatients(db, key(), keep, dup, "Data ganda: orang yang sama"));
    expect(await wishOf(keep)).toMatchObject({ reminder: "phone", note: "Jawab setelah jam lima" });
    expect((await as(FO, (db) => patientHistory(db, keep))).map((r) => r.note)).toEqual(["Tanya jadwal"]);
  });
  it("stands in the copy she may ask for", () => {
    const d = { request_id: "x", requested_at: "2026-12-25T03:00:00Z", clinic: "PT", timezone: TZ, patient: { name: "A", mrn: "RM-1", birth_date: "1990-01-01" }, records: [],
      service: { id: "1", staff_id: null, staff: null, closed_room: true, no_calls: false, reminder: "phone", special: true, note: "Suka teh", at: "2026-12-24T03:00:00Z", by: "Rina" } } as CopyData;
    expect(copyLines(d).map((l) => l.text).join("|")).toContain("Tamu khusus; Minta ruang tertutup; Pengingat lewat telepon; Suka teh");
  });
});

describe("Catat Kontak and Riwayat hubungan", () => {
  it("a double press notes one contact; a promise needs a day and stands on the list until somebody speaks to her", async () => {
    const pt = await patient(A, "Pasien Telepon"), k = key();
    expect(await why(say(FO, pt, { result: "minta_dihubungi_lagi" }))).toBe("ERR_INVALID_INPUT:next_on");
    expect(await why(say(FO, pt, { result: "minta_dihubungi_lagi", nextOn: day(-1) }))).toBe("ERR_INVALID_INPUT:next_on");
    for (let i = 0; i < 2; i++) await say(FO, pt, { result: "minta_dihubungi_lagi", nextOn: day(0), note: "Sore hari" }, k);
    expect(await count("patient_contacts where patient_id = $1", pt)).toBe(1);
    const mine = async (p = FO) => (await as(p, (db) => callbacks(db, p.branch ?? A.b1))).filter((c) => c.patient_id === pt);
    expect(await mine()).toMatchObject([{ next_on: day(0), note: "Sore hari" }]);
    expect(await mine(FO2)).toEqual([]); // another branch made no promise
    expect(await why(as(FO2, (db) => callbacks(db, A.b1)))).toMatch(/^ERR_NOT_FOUND/);
    await say(CS, pt, { result: "tidak_merespons" });
    expect(await mine()).toEqual([]);
    const last = (await as(FO, (db) => aboutPatients(db, [pt]))).last[pt];
    expect(lastText(last, () => "hari ini")).toBe(`Terakhir dihubungi hari ini oleh ${last.by}: tidak merespons`);
  });
  it("each role sees in the list what it may read where it stands", async () => {
    const pt = await patient(A, "Pasien Riwayat");
    await say(FO, pt, {});
    await h.admin.query(`insert into followups (tenant_id, branch_id, patient_id, rule_code, source_kind, source_id, step, role_queue, original_due_on, due_on) values ($1, $2, $3, 'dormant', 'patient', $3, 'd90', 'cs', current_date, current_date)`, [A.tenantId, A.b1, pt]);
    await h.admin.query(`insert into followups (tenant_id, branch_id, patient_id, rule_code, source_kind, source_id, step, role_queue, original_due_on, due_on) values ($1, $2, $3, 'control_due', 'consultation_control', $3, 'd0', 'bc', current_date, current_date)`, [A.tenantId, A.b1, pt]);
    const kinds = async (p: P) => (await as(p, (db) => patientHistory(db, pt))).map((r) => (r.kind === "task" ? r.what : r.kind)).sort();
    expect(await kinds(FO)).toEqual(["contact"]);
    expect(await kinds(BC)).toEqual(["contact", "control_due"]);
    expect(await kinds(CS)).toEqual(["contact", "control_due", "dormant"]);
    expect(await kinds(MGR)).toEqual(["contact", "control_due", "dormant"]);
    // a score and a first question at another branch: for who reads that branch's (outside review 040 of 25 December); that there was a survey stays in the list
    const there = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b2, pt, FO2.staffId])).rows[0].id as string;
    for (const t of ["surveys", "leads"]) await h.admin.query(`alter table ${t} disable trigger user`);
    await h.admin.query(`insert into surveys (tenant_id, branch_id, visit_id, patient_id, score, review_eligible, command_key, recorded_by, recorded_as) values ($1, $2, $3, $4, 3, false, $5, $6, 'central_cs')`, [A.tenantId, A.b2, there, pt, key(), CS.staffId]);
    await h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, patient_id, created_by, created_as, command_key) values ($1, $2, 'whatsapp', 'new', $3, $4, 'central_cs', $5)`, [A.tenantId, A.b2, pt, CS.staffId, key()]);
    for (const t of ["surveys", "leads"]) await h.admin.query(`alter table ${t} enable trigger user`);
    const seen = async (p: P) => (await as(p, (db) => patientHistory(db, pt))).filter((r) => r.kind === "survey" || r.kind === "lead").map((r) => [r.kind, r.kind === "survey" ? r.what : null]).sort();
    expect(await seen(CS)).toEqual([["lead", null], ["survey", "3"]]);
    for (const p of [MGR, BC]) expect(await seen(p)).toEqual([["survey", null]]);
    for (const p of [NUR, FIN]) expect(await why(as(p, (db) => patientHistory(db, pt)))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("names the next appointment", async () => {
    const pt = await patient(A, "Pasien Berikutnya");
    await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: facial, startsAt: at(day(2), "10:00"), staffId: NUR.staffId, channel: "staff" }));
    expect(await as(FO, (db) => nextAppointments(db, pt))).toMatchObject([{ startsAt: at(day(2), "10:00"), service: "Layanan FACIAL" }]);
  });
});
