// Seed of tests/ui/daftar-klinis.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only). PLAN.md ranks 7 to 10. One live clinic, one
// branch. Ayu Paket: intake sent, allergic to Lidokain, a package with 3 of 5 sessions left and a package reminder of the BC. Eka Baru: came before
// Ayu, a draft intake (allergy answered with "Tidak ada") the BC sends in the browser. Citra Kemarin: yesterday's draft of the doctor. Bunga Ruang and Gita Ruang: a signed examination with a plan
// that still needs a consent; Bunga has a second plan without one. Hana Siap: came after them, signed consent, can start; owns a package. Ani Janji: a booking later today, not arrived. Rina Tunggu and Sari Tambah: requests waiting for the doctor.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { openIntake, saveIntake, sendIntake } from "../../../src/modules/clinical/intake/intake";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { createRequest } from "../../../src/modules/clinical/requests/requests";
import { reserveSession, setPackageContents } from "../../../src/modules/packages/packages";
import { confirmSelection } from "../../../src/modules/pharmacy/pharmacy";
import { stepUpForTests } from "../../support/step-up";
import { PASSWORD, startSeed } from "./_clinic";
import { png } from "../../support/png";

it("seeds the clinical lists browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const q = (sql: string, args: unknown[] = []) => s.h.admin.query(sql, args);
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Daftar Sintetis");
  const b = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "own.w66@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const staff = (key: string, name: string, role: "facility_head" | "doctor" | "nurse" | "bc" | "fo_cashier") => s.person(t, `${key}.w66@klinik-sintetis.test`, name, [role], [b]);
  const fh = await staff("fh", "dr. Penanggung Jawab", "facility_head");
  const doc = await staff("doc", "dr. Maya", "doctor");
  const nur = await staff("nur", "Ners Dita", "nurse");
  const bc = await staff("bc", "Bela Pendamping", "bc");
  const fo = await staff("fo", "Lina Front Office", "fo_cashier");
  // Pasien berikutnya offers only whom this person may treat (0674): the nurse has her licences.
  for (const [kind, br] of [["str", null], ["sipp", b]] as const) {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, $3, $4, 'Konsil Kesehatan', 'perawat', $5, '2024-01-01', $6, $7) returning id`, [t, nur.staffId, kind, `DK-${kind}`, br, br && "2099-12-31", own.staffId])).rows[0].id;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
  }

  const svc = await s.as(own, (db) => publish(db, { kind: "service", code: "UI-FAC" }, {
    name: "Facial Hidrasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 250_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan facial.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }],
  } as never, "Layanan baru"));
  if (svc.approvalId) await s.as(fh, (db) => decideApproval(db, svc.approvalId!, true));
  const pack = await s.as(own, (db) => publish(db, { kind: "package", code: "UI-PKT" }, { name: "Paket Glow 5x", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_250_000, installments_allowed: true, validity_days: 90 } as never, "Paket baru"));
  await s.as(own, (db) => setPackageContents(db, k(), pack.versionId, [{ serviceItemId: svc.itemId, count: 5 }]));

  const patient = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await q(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-14', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3, $6, 'fo_cashier') returning id`,
      [t, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), fo.staffId])).rows[0].id as string;
  };
  // `ago` in minutes, under an hour; one day is 1440. In the first hour after the WIB midnight the minutes shrink in proportion, so a visit of
  // today never lands on yesterday and the order of arrival stays.
  const visit = async (p: string, ago: number) => (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
    select $1, $2, $3, 'walk_in', $4, case when $5 >= 1440 then now() - make_interval(mins => $5) else now() - least(interval '1 hour', now() - d.start) * ($5 / 60.0) end
      from (select date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' as start) d returning id`,
    [t, b, p, fo.staffId, ago])).rows[0].id as string;
  const intake = async (v: string, allergy: string, send: boolean) => {
    const { intakeId } = await s.as(bc, (db) => openIntake(db, k(), v));
    await s.as(bc, (db) => saveIntake(db, k(), intakeId, { complaint: "Kulit kusam", facts: [{ kind: "allergy", value: allergy }, { kind: "skincare", value: "Sabun wajah" }, { kind: "medication", value: "Tidak ada" }] }));
    if (send) await s.as(bc, (db) => sendIntake(db, k(), intakeId));
  };
  const planned = async (name: string, ago: number, second = false) => {
    const p = await patient(name);
    const v = await visit(p, ago);
    await intake(v, "Lidokain", true);
    const { examId } = await s.as(doc, (db) => openExam(db, k(), v));
    const { planId } = await s.as(doc, (db) => createPlan(db, k(), examId, "Program Kulit", "Kulit kusam"));
    const { itemId } = await s.as(doc, (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: svc.versionId, qty: 1 }));
    if (second) {
      const old = await s.as(doc, (db) => createPlan(db, k(), examId, "Program Lama", "Kulit kusam"));
      await s.as(doc, (db) => addPlanItem(db, k(), examId, old.planId, { stage: 1, catalog_version_id: svc.versionId, qty: 1 }));
    }
    await s.withSecondFactor(doc, () => s.as(doc, (db) => signRecord(db, k(), examId, stepUpForTests())));
    return { p, v, planId, itemId };
  };

  const ayu = await patient("Ayu Paket");
  const ayuVisit = await visit(ayu, 25);
  await intake(ayuVisit, "Lidokain", true);
  const buys = async (patientId: string) => {
    const { invoiceId } = await s.as(fo, (db) => openKasirInvoice(db, k(), { patientId }));
    await s.as(fo, (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: pack.itemId, quantity: 1 }]));
    await s.as(fo, (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 1_250_000, cashTendered: 1_250_000 }]));
    return (await q(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  };
  const pkg = await buys(ayu);
  for (let i = 0; i < 2; i++) await s.as(fo, (db) => reserveSession(db, k(), pkg, ayuVisit));
  await q(`select followup_create($1, $2, $3, 'package_expiry', 'package', $4, 'd14', 'bc', $5, (clock_timestamp() at time zone 'Asia/Jakarta')::date, clock_timestamp())`, [t, b, ayu, pkg, bc.staffId]);

  const ekaVisit = await visit(await patient("Eka Baru"), 35);
  await intake(ekaVisit, "Tidak ada", false);

  const citraVisit = await visit(await patient("Citra Kemarin"), 1440);
  await s.as(doc, (db) => openExam(db, k(), citraVisit));

  const bunga = await planned("Bunga Ruang", 50, true);
  const gita = await planned("Gita Ruang", 40);
  const hana = await planned("Hana Siap", 12);
  const tx = await s.as(doc, (db) => consentText(db, hana.v, hana.planId));
  await s.as(doc, (db) => captureConsent(db, k(), { visitId: hana.v, planId: hana.planId, signer: "patient", expectedHash: tx.content_hash, signature: png() }));
  // She can start: her choice is confirmed, billed and paid (ruang/record-text.ts withChoice). The package bought after it stays whole.
  await s.as(fo, (db) => confirmSelection(db, k(), hana.v, { items: [{ planItemId: hana.itemId }] }));
  const bill = await s.as(fo, (db) => openKasirInvoice(db, k(), { patientId: hana.p, visitId: hana.v }));
  await s.as(fo, (db) => issueKasirInvoice(db, k(), bill.invoiceId, [{ itemId: svc.itemId, quantity: 1 }]));
  await s.as(fo, (db) => receivePayment(db, k(), bill.invoiceId, [{ method: "cash", amount: 250_000, cashTendered: 250_000 }]));
  await buys(hana.p);

  // Later today, halfway to the WIB midnight, so a late run never lands on tomorrow (as ringkasan-peran.seed.ts).
  const ani = await patient("Ani Janji");
  await q(`alter table appointments disable trigger user`);
  try {
    await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
      select $1, $2, $3, $4, $5, x.at, x.at + interval '30 minutes', 'booked', 'phone', $6, 'fo_cashier'
        from (select now() + ((((now() at time zone 'Asia/Jakarta')::date + 1)::timestamp at time zone 'Asia/Jakarta') - now()) / 2 as at) x`, [t, b, ani, svc.versionId, nur.staffId, fo.staffId]);
  } finally {
    await q(`alter table appointments enable trigger user`);
  }

  const ask = async (name: string, ago: number) => {
    const p = await planned(name, ago);
    return (await s.as(nur, (db) => createRequest(db, k(), p.v, { kind: "addition", planId: p.planId, catalogVersionId: svc.versionId, stage: 2, qty: 1, reason: "Pasien minta tambahan" }))).requestId;
  };
  const rina = await ask("Rina Tunggu", 30);
  const sari = await ask("Sari Tambah", 20);

  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people: { doc, nur, bc, fo, fh }, tenantId: t, branch: b,
    visits: { ayu: ayuVisit, eka: ekaVisit, citra: citraVisit, bunga: bunga.v, gita: gita.v, hana: hana.v }, requests: { rina, sari }, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
