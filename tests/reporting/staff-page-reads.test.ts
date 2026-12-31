// Count actual PostgreSQL round trips, not elapsed time on a shared runner.
import pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { loadAntrean } from "../../src/app/(app)/antrean/data";
import { loadJadwal } from "../../src/app/(app)/jadwal/data";
import { loadInvoice, loadQueue as cashier } from "../../src/app/(app)/kasir/data";
import { loadPatientProfile } from "../../src/app/(app)/pasien/[id]/data";
import { loadQueue as exams } from "../../src/app/(app)/pemeriksaan/data";
import { cabangIn } from "../../src/app/(app)/ringkasan/cabang/load";
import { loadList } from "../../src/app/(app)/ruang/data";
import { commercialCatalog } from "../../src/modules/catalog/catalog";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { listControls } from "../../src/modules/cashier/consultation/consultation";
import { takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { setServices } from "../../src/modules/org/branches/branches";
import { activeContext } from "../../src/modules/org/context/context";
import { publishConsentText } from "../../src/modules/patients/consents/consents";
import { changeSetting } from "../../src/modules/settings/settings";
import { key, type P, type PackageWorld, packageWorld } from "../packages/package-world";

let w: PackageWorld;
let active: Awaited<ReturnType<typeof activeContext>>;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => w.app, requestContext: async () => ({ kind: "ok", active }),
}));
beforeAll(async () => { w = await packageWorld(); });
afterAll(() => w?.close());

async function read<T extends { kind: string }>(p: P, load: () => Promise<T>) {
  active = await activeContext(w.app, p.acc, { tenantId: p.tenantId, role: p.role, branchId: p.branch });
  const queries = vi.spyOn(pg.Client.prototype, "query");
  try {
    const data = await load();
    if (data.kind !== "ok") throw new Error(data.kind);
    const sql = queries.mock.calls.map(([text]) => String(text));
    return { data: data as Extract<T, { kind: "ok" }>, count: (re: RegExp) => sql.filter((s) => re.test(s)).length };
  } finally {
    queries.mockRestore();
  }
}

it("an empty doctor queue does no optional allergy or package work", async () => {
  const { data, count } = await read(w.DOC, exams);
  expect(data.queue.visits).toEqual([]);
  expect(data.allergyAnswers.size).toBe(0);
  expect(data.packages?.size).toBe(0);
  expect(count(/queue_answers|sessions_left/)).toBe(0);
});

it("read-only Jadwal needs no service picker reads", async () => {
  const { data, count } = await read(w.NUR, () => loadJadwal({}));
  expect(data.services).toEqual([]);
  expect(count(/branch_services|catalog_commercial/)).toBe(0);
});

it("the daily calendar has neither a picker nor a booking rule to display", async () => {
  const { count } = await read(w.FO, () => loadJadwal({}));
  expect(count(/branch_services|catalog_commercial|jadwal_set10|setting_value_at/)).toBe(0);
});

for (const [name, load] of [["Janji Baru", () => loadJadwal({ aksi: "baru" })], ["Papan", () => loadJadwal({ tampilan: "papan" })], ["Antrean", () => loadAntrean({})]] as const) {
  it(`${name} gets only the active branch's offered services in one read`, async () => {
    await w.as(w.OWN, (db) => setServices(db, w.A.b1, [w.facial]));
    await w.as(w.OWN, (db) => setServices(db, w.A.b2, [w.laser]));
    const { data, count } = await read(w.FO, async () => await load());
    expect(data.services?.map((s) => s.versionId)).toEqual([w.facialV]);
    if (name === "Janji Baru") expect(count(/setting_value_at/)).toBe(1);
    expect(count(/branch_services|catalog_commercial/)).toBe(1);
  });
}

it("Papan offers the same services in the same order as the whole catalog kept to the branch", async () => {
  await w.packageItem("PK-NOT-OFFERED", 900_000, [{ serviceItemId: w.facial, count: 1 }]);
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [w.laser, w.facial]));
  const whole = (await w.as(w.FO, (db) => commercialCatalog(db))).filter((r) => r.kind === "service" && [w.laser, w.facial].includes(r.itemId));
  const { data } = await read(w.FO, () => loadJadwal({ tampilan: "papan" }));
  expect(data.services.map((s) => s.versionId)).toEqual(whole.map((r) => r.versionId));
  expect(whole.map((r) => r.versionId)).toEqual([w.facialV, w.laserV]);
});

it("Ruang maps open visits once for both allergy readers", async () => {
  const { v: id } = await w.visitWith(await w.patient(w.A, w.A.b1), w.A.b1, [w.facialV]);
  const { data, count } = await read(w.NUR, loadList);
  expect(data.allergies?.get(id)).toEqual([]);
  expect(data.answers?.get(id)).toBe("ask");
  expect(count(/from visits where id = any/i)).toBe(1);
});

it("Kasir reads controls once for the whole consultation queue", async () => {
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
  for (let i = 0; i < 3; i++) {
    const v = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1);
    await w.as(w.DOC, (db) => openExam(db, key(), v));
  }
  const { data, count } = await read(w.FO, cashier);
  expect(data.q.consultation_due.length).toBeGreaterThanOrEqual(3);
  for (const r of data.q.consultation_due) {
    expect(data.controls[r.visit_id]).toEqual([]);
    expect(data.complaints[r.visit_id]).toEqual([]);
  }
  expect(count(/control_list\(/)).toBe(1);
});

it("Kasir loadInvoice reads take-offs and packages once each", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const pkgItem = await w.packageItem("PK-ONCE", 1_500_000, [{ serviceItemId: w.facial, count: 2 }]);
  const { invoiceId } = await w.sell(w.FO, pid, pkgItem);
  const { data, count } = await read(w.FO, () => loadInvoice(invoiceId));
  expect(data.packaged.length).toBe(1);
  expect(data.minDp).toBeGreaterThan(0);
  expect(data.taken).toEqual({});
  expect(data.moves).toEqual([]);
  expect(count(/from invoice_line_take_offs where invoice_id/i)).toBe(1);
  expect(count(/from packages where invoice_id/i)).toBe(1);
});

it("Kasir gives each waiting patient their own free control, as control_list gives it alone", async () => {
  const due = (await read(w.FO, cashier)).data.q.consultation_due;
  const [one, other] = due.map((r) => ({ visit: r.visit_id, patient: r.patient!.id }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: one.patient, counter: false }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.laser, quantity: 1 }]));
  await w.h.admin.query(`alter table consultation_controls disable trigger consultation_controls_guard`);
  await w.h.admin.query(`insert into consultation_controls (tenant_id, branch_id, patient_id, invoice_line_id, seq, control_date, valid_until, scheduled_by, scheduled_as, command_key)
    select l.tenant_id, i.branch_id, i.patient_id, l.id, 1, current_date + 3, current_date + 10, $2, 'fo_cashier', $3 from invoice_lines l join invoices i on i.id = l.invoice_id where i.id = $1`,
    [invoiceId, w.FO.staffId, key()]);
  await w.h.admin.query(`alter table consultation_controls enable always trigger consultation_controls_guard`);
  const { data } = await read(w.FO, cashier);
  const alone = await w.as(w.FO, (db) => listControls(db, one.patient));
  expect(alone.controls).toHaveLength(1);
  expect(data.controls[one.visit]).toMatchObject([{ id: alone.controls[0].id, item: "Laser Paket", valid_until: alone.controls[0].valid_until }]);
  expect(data.controls[other.visit]).toEqual([]);
});

it("Kasir loadInvoice adds up two take-offs of one line and names their receipts", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 3 }, { itemId: w.laser, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_500_000, cashTendered: 1_500_000 }]));
  const line = (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1 and quantity = 3`, [invoiceId])).rows[0].id as string;
  for (let i = 0; i < 2; i++) await w.as(w.FO, (db) => takeOffLine(db, key(), line, { quantity: 1, cause: "patient", reason: "Pasien batal satu", destination: "balance" }));
  const sums = (await w.h.admin.query(`select sum(quantity)::int q, sum(cancelled_amount)::float8 c, sum(moved_amount)::float8 m, array_remove(array_agg(receipt_id), null) r
    from invoice_line_take_offs where invoice_id = $1`, [invoiceId])).rows[0];
  expect(sums).toMatchObject({ q: 2, c: 900_000, m: 300_000 }); // the second one moves what was paid over to the other item, with a receipt
  expect(sums.r).toHaveLength(1);
  const { data } = await read(w.FO, () => loadInvoice(invoiceId));
  expect(data.taken).toEqual({ [line]: { quantity: 2, cancelled: sums.c, moved: sums.m } });
  expect([...data.moves].sort()).toEqual([...sums.r].sort());
});

it("Profil Pasien Persetujuan loads all four consent texts in one query", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  await w.as(w.OWN, (db) => publishConsentText(db, { purpose: "care_notice", body: "Persetujuan perawatan" }));
  await w.as(w.OWN, (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Persetujuan promo" }));
  const { data, count } = await read(w.FO, () => loadPatientProfile(pid, "persetujuan"));
  expect(data.texts.care_notice?.body).toBe("Persetujuan perawatan");
  expect(data.texts.marketing_wa?.body).toBe("Persetujuan promo");
  expect(data.texts.clinical_photo).toBeNull();
  expect(count(/from consent_texts/i)).toBe(1);
});

it("Ringkasan Cabang reads appointments_window once across today and summary", async () => {
  const { data, count } = await read(w.MGR, () => w.as(w.MGR, (db) => cabangIn(db, "manager", w.A.b1)));
  expect(["ok", "empty"]).toContain(data.state.kind);
  expect(count(/appointments_window\(/i)).toBe(1);
  expect(count(/select timezone.*from branches/i)).toBe(1);
});
