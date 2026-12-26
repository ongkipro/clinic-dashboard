// HYG-AUDIT-72: seed for tests/ui/ringkasan-owner.spec.ts (Ringkasan Owner weekly K1/K2 trend; synthetic, pnpm ui:run, not in pnpm test).
// A live clinic, one branch (Cabang Kemang): Owner, facility head, doctor and nurse (verified credentials), FO. Eight trend weeks (this
// calendar week and the seven before it, WIB) built with the real commands — kasir invoices and payments, balance top-ups, the treatment
// chain (exam, plan, signed record, consent, start, finish), a cash refund exception (owner-approved, paid) — then each fact's own date
// column is moved into its week (payments.received_at, refunds.paid_at, treatment_executions.started_at/finished_at: the columns K1/K2 read,
// 0131 kpi_k1_facts / kpi_k2_facts), the same disable-trigger pattern the other seeds use. K1 = money in − cash refunds; K2 = delivered net.
// Weeks ago → K1 / K2 (rupiah):
//   7: 900,000 / 500,000 · 6: 1,200,000 / 500,000 · 5: 0 / 0 (a quiet week: the model reads "no rows" as Rp0, a gap is only a failed reader)
//   4: 1,900,000 / 500,000 (a facial, serum ×3 900,000 at the counter, and the next week's facial paid ahead)
//   3: −600,000 / 500,000 (top-up 300,000 − the serum's 900,000 cash refund: net negative) · 2: 1,500,000 / 500,000 · 1: 600,000 / 0
//   0 (this week): 500,000 / 500,000.
// The seed reads the eight windows back through the real dashboard_kpi reader and fails loudly when they differ. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { publish } from "../../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { payRefund, requestRefund } from "../../../src/modules/cashier/receivables/receivables";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { saveItem } from "../../../src/modules/inventory/stock";
import { topUpBalance } from "../../../src/modules/packages/packages";
import { kpi } from "../../../src/modules/reporting/dashboards/dashboards";
import { finishTreatment, startTreatment } from "../../../src/modules/treatment/treatment";
import { periods, wibToday } from "../../../src/app/(app)/ringkasan/owner/period";
import { stepUpForTests } from "../../support/step-up";
import { changeSetting, settingValue } from "../../../src/modules/settings/settings";
import type { Value } from "../../../src/modules/settings/spec";
import { startSeed } from "./_clinic";
import { png } from "../../support/png";

// oldest first, as the trend: index i = 7 − weeks ago
const EXPECTED = [[900_000, 500_000], [1_200_000, 500_000], [0, 0], [1_900_000, 500_000], [-600_000, 500_000], [1_500_000, 500_000], [600_000, 0], [500_000, 500_000]];

it("seeds the Ringkasan Owner trend browser check", { timeout: 600_000 }, async () => {
  const s = await startSeed();
  const q = (sql: string, args: unknown[] = []) => s.h.admin.query(sql, args);
  const t = await s.clinic("PT Klinik Tren Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "owner.tren@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const fh = await s.person(t, "pj.tren@klinik-sintetis.test", "dr. Penanggung Jawab", ["facility_head"], [b1]);
  const doc = await s.person(t, "dokter.tren@klinik-sintetis.test", "dr. Maya", ["doctor"], [b1]);
  const nur = await s.person(t, "perawat.tren@klinik-sintetis.test", "Ners Dita", ["nurse"], [b1]);
  const fo = await s.person(t, "fo.tren@klinik-sintetis.test", "Lina Front Office", ["fo_cashier"], [b1]);
  const ph = await s.person(t, "apoteker.tren@klinik-sintetis.test", "Sari Apoteker", ["pharmacist"], [b1]);
  const adm = await s.person(t, "pusat.tren@klinik-sintetis.test", "Dewi Pusat", ["admin_pusat"]);
  const k = () => crypto.randomUUID();
  const off = async <R>(tables: string[], fn: () => Promise<R>) => {
    const tg: [string, string][] = [];
    for (const tb of tables) for (const r of (await q(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`, [tb])).rows) tg.push([tb, r.tgname]);
    for (const [tb, g] of tg) await q(`alter table ${tb} disable trigger ${g}`);
    try { return await fn(); } finally { for (const [tb, g] of tg) await q(`alter table ${tb} enable always trigger ${g}`); }
  };
  // credentials: the doctor signs (an enrolled factor for the seeding only), the nurse performs (STR + SIPP)
  await q(`update auth_user set two_factor_enabled = true where id = $1`, [doc.acc]);
  for (const [who, kind, br, prof] of [[doc, "str", null, "dokter"], [doc, "sip", b1, "dokter"], [nur, "str", null, "perawat"], [nur, "sipp", b1, "perawat"]] as const) {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', $5, $6, '2024-01-01', $7, $8) returning id`,
      [t, who.staffId, kind, `TR-${kind}-${prof}`, prof, br, br ? "2099-12-31" : null, own.staffId])).rows[0].id as string;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
  }
  const room = (await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan 1', 'treatment') returning id`, [t, b1])).rows[0].id as string;
  const svc = await s.as(own, (db) => publish(db, { kind: "service", code: "TR-FAC" }, {
    name: "Facial Tren", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }],
  } as never, "Layanan baru"));
  if (svc.approvalId) await s.as(fh, (db) => db.query(`select approval_decide($1, true, null)`, [svc.approvalId]));
  const serum = (await s.as(own, (db) => publish(db, { kind: "product", code: "TR-SRM" }, { name: "Serum Tren", tax_category: "non_object", tax_basis: "Barang", normal_price: 300_000 } as never, "Produk"))).itemId as string;
  await s.as(ph, (db) => saveItem(db, k(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true })); // a product sells only as a stock item
  let mrn = 79000;
  const patient = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await q(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
        marital_status, registered_branch_id, created_by, created_as)
      values ($1, $2, $3, '1990-06-15', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $6, $7, 'fo_cashier') returning id`,
      [t, `RM-00000000${++mrn}`, name, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), b1, fo.staffId])).rows[0].id as string;
  };
  // Move what a step wrote into its week: the facts created since `mark` get the date of Wednesday 10:00 WIB of the week `ago` weeks back
  // (this week: left at now). Only the columns K1 / K2 date by (and started_at with finished_at, so a treatment stays ordered).
  const mark = async () => (await q(`select clock_timestamp() t`)).rows[0].t as Date;
  const into = async (since: Date, ago: number) => {
    if (ago === 0) return;
    const at = `((date_trunc('week', now() at time zone 'Asia/Jakarta')::date - 7 * $3::int + 2)::timestamp + time '10:00') at time zone 'Asia/Jakarta'`;
    await off(["payments", "refunds", "treatment_executions"], async () => {
      await q(`update payments set received_at = ${at} where tenant_id = $1 and received_at >= $2`, [t, since, ago]);
      await q(`update refunds set paid_at = ${at} where tenant_id = $1 and paid_at >= $2`, [t, since, ago]);
      await q(`update treatment_executions set started_at = ${at} - interval '40 minutes', finished_at = ${at} where tenant_id = $1 and finished_at >= $2`, [t, since, ago]);
    });
  };
  // A booked visit with a signed plan and consent for one Facial (the ringkasan-peran chain); the appointment and visit rows are seeded raw
  // as there (their real path is the booking flow, proven by its own specs).
  let slot = 0; // each visit its own room slot (30 minutes, 40 apart, all earlier today) so the reservations never overlap
  const visit = async (name: string) => {
    const pid = await patient(name);
    const ago = 30 + 40 * ++slot;
    const apt = await off(["appointments"], async () => (await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at,
        state, channel, created_by, created_as, state_changed_at, state_changed_by) values ($1, $2, $3, $4, $5, now() - make_interval(mins => $7), now() - make_interval(mins => $7 - 30),
        'arrived', 'phone', $6, 'fo_cashier', now() - make_interval(mins => $7), $6) returning id`, [t, b1, pid, svc.versionId, nur.staffId, fo.staffId, ago])).rows[0].id as string);
    await q(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at, active)
       select $1, $2, $3, 'room', $4, starts_at, ends_at, true from appointments where id = $3`, [t, b1, apt, room]);
    const v = (await q(`insert into visits (tenant_id, branch_id, patient_id, appointment_id, kind, checked_in_by) values ($1, $2, $3, $4, 'booked', $5) returning id`,
      [t, b1, pid, apt, fo.staffId])).rows[0].id as string;
    const { examId } = await s.as(doc, (db) => openExam(db, k(), v));
    const { planId } = await s.as(doc, (db) => createPlan(db, k(), examId, "Program Tren", "Kulit kusam"));
    const { itemId } = await s.as(doc, (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: svc.versionId, qty: 1 }));
    await s.as(doc, (db) => signRecord(db, k(), examId, stepUpForTests()));
    const ct = await s.as(doc, (db) => consentText(db, v, planId));
    await s.as(doc, (db) => captureConsent(db, k(), { visitId: v, planId, signer: "patient", expectedHash: ct.content_hash, signature: png() }));
    return { pid, v, item: itemId as string };
  };
  const payFacial = async (x: { pid: string; v: string }, ago: number) => {
    const m = await mark();
    const { invoiceId } = await s.as(fo, (db) => openKasirInvoice(db, k(), { patientId: x.pid, visitId: x.v }));
    await s.as(fo, (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: svc.itemId, quantity: 1 }]));
    await s.as(fo, (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    await into(m, ago);
  };
  const treat = async (x: { v: string; item: string }, ago: number) => {
    const m = await mark();
    const e = await s.as(nur, (db) => startTreatment(db, k(), x.v, { planItemId: x.item, performerId: nur.staffId, identityConfirmed: true }));
    await s.as(nur, (db) => finishTreatment(db, k(), e.executionId, { outcome: "completed" }));
    await into(m, ago);
  };
  const facial = async (name: string, paidAgo: number, doneAgo: number) => {
    const x = await visit(name);
    await payFacial(x, paidAgo);
    await treat(x, doneAgo);
  };
  const topUp = async (name: string, amount: number, ago: number) => {
    const m = await mark();
    const pid = await patient(name);
    await s.as(fo, (db) => topUpBalance(db, k(), pid, b1, { method: "cash", amount, cashTendered: amount }));
    await into(m, ago);
  };

  await facial("Siti Rahma", 7, 7); await topUp("Ani Wijaya", 400_000, 7);
  await facial("Dewi Lestari", 6, 6); await topUp("Rina Kusuma", 700_000, 6);
  // 5 weeks ago: nothing
  await facial("Maya Sari", 4, 4);
  await facial("Putri Ayu", 4, 3); // paid ahead, treated the next week
  // serum ×3 at the counter (900,000), refunded in cash the next week (an owner-approved exception): that week's K1 is net negative
  let m = await mark();
  const ayu = await patient("Ayu Pratiwi");
  const { invoiceId: invSerum } = await s.as(fo, (db) => openKasirInvoice(db, k(), { counter: true, patientId: ayu }));
  await s.as(fo, (db) => issueKasirInvoice(db, k(), invSerum, [{ itemId: serum, quantity: 3 }]));
  await s.as(fo, (db) => receivePayment(db, k(), invSerum, [{ method: "cash", amount: 900_000, cashTendered: 900_000 }]));
  await into(m, 4);
  m = await mark();
  const line = (await q(`select id from invoice_lines where invoice_id = $1`, [invSerum])).rows[0].id as string;
  const r = await s.as(fo, (db) => requestRefund(db, k(), line, { amount: 900_000, destination: "cash", reason: "Pasien membatalkan pembelian" }));
  if (r.approval_id) await s.as(own, (db) => decideApproval(db, r.approval_id!, true));
  if ((await q(`select state from refunds where id = $1`, [r.refund_id])).rows[0].state !== "paid") await s.as(fo, (db) => payRefund(db, k(), r.refund_id, "cash"));
  await into(m, 3);
  await topUp("Lia Hartono", 300_000, 3);
  await facial("Nina Kartika", 2, 2); await topUp("Sari Wulandari", 1_000_000, 2);
  await topUp("Tari Anggraini", 600_000, 1);
  await facial("Wulan Dari", 0, 0);

  // One request waits for the owner: only then the header has its primary "Buka Persetujuan" (UX-5).
  const now = await s.as(own, (db) => settingValue<Record<string, Value>>(db, "SET-43"));
  await s.as(adm, (db) => changeSetting(db, { key: "SET-43", branchId: null, value: { ...now, po_owner: 15_000_000 } as never, reason: "Pembelian rutin sering di atas sepuluh juta" }));

  // read the eight windows back through the real reader, as the page does
  const p = periods("minggu", wibToday(new Date()));
  const got: [number, number][] = [];
  for (const w of p.weeks) {
    const [k1, k2] = [await s.as(own, (db) => kpi(db, { kpi: "k1", ...w })), await s.as(own, (db) => kpi(db, { kpi: "k2", ...w }))];
    got.push([k1.total ?? 0, k2.total ?? 0]);
  }
  if (JSON.stringify(got) !== JSON.stringify(EXPECTED)) throw new Error(`trend weeks differ: got ${JSON.stringify(got)} expected ${JSON.stringify(EXPECTED)}`);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ password: "kuda-laut berenang 2026", ownerEmail: own.email, tenantId: t, branch: b1,
    weeks: p.weeks, expected: EXPECTED, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
