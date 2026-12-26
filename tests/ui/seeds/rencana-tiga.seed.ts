// Seed of tests/ui/rencana-tiga.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only). One live clinic, one branch, a laser and a package of three of it.
// Rani Rencana: with the doctor, a plan without an item. Tia Paket: a plan of 3, the package paid. Vina Paket: the same, 3 chosen for today. Nana Bayar: a plan of 3 without a package.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { setPackageContents } from "../../../src/modules/packages/packages";
import { confirmSelection } from "../../../src/modules/pharmacy/pharmacy";
import { png } from "../../support/png";
import { stepUpForTests } from "../../support/step-up";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the plan of three browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const q = (sql: string, args: unknown[] = []) => s.h.admin.query(sql, args);
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Rencana Sintetis");
  const b = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "own.tiga@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const staff = (key: string, name: string, role: "facility_head" | "doctor" | "bc" | "fo_cashier") => s.person(t, `${key}.tiga@klinik-sintetis.test`, name, [role], [b]);
  const fh = await staff("fh", "dr. Penanggung Jawab", "facility_head");
  const doc = await staff("doc", "dr. Maya", "doctor");
  const bc = await staff("bc", "Bela Pendamping", "bc");
  const fo = await staff("fo", "Lina Front Office", "fo_cashier");
  for (const [kind, br] of [["str", null], ["sip", b]] as const) {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [t, doc.staffId, kind, `UI-doc-${kind}`, br, br ? "2099-12-31" : null, own.staffId])).rows[0].id as string;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
  }
  await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan 1', 'treatment')`, [t, b]);
  const laser = await s.as(own, (db) => publish(db, { kind: "service", code: "RT-LAS" }, {
    name: "Laser Toning", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_200_000, category: "laser_non_ablative", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan Laser Toning.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (laser.approvalId) await s.as(fh, (db) => decideApproval(db, laser.approvalId!, true));
  const pack = await s.as(own, (db) => publish(db, { kind: "package", code: "RT-PKT" }, { name: "Paket Laser 3x", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 3_000_000, installments_allowed: true } as never, "Paket baru"));
  await s.as(own, (db) => setPackageContents(db, k(), pack.versionId, [{ serviceItemId: laser.itemId, count: 3 }]));

  const seen = async (name: string, qty: number, o: { packaged?: true; choose?: string } = {}) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const p = (await q(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-14', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3, $6, 'fo_cashier') returning id`,
      [t, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), fo.staffId])).rows[0].id as string;
    if (o.packaged) {
      const { invoiceId } = await s.as(fo, (db) => openKasirInvoice(db, k(), { patientId: p }));
      await s.as(fo, (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: pack.itemId, quantity: 1 }]));
      await s.as(fo, (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 3_000_000, cashTendered: 3_000_000 }]));
    }
    const v = (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, fo.staffId])).rows[0].id as string;
    const { examId } = await s.as(doc, (db) => openExam(db, k(), v));
    const { planId } = await s.as(doc, (db) => createPlan(db, k(), examId, "Program Flek", "Melasma ringan"));
    if (qty === 0) return v;
    const { itemId } = await s.as(doc, (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: laser.versionId, qty }));
    await s.withSecondFactor(doc, () => s.as(doc, (db) => signRecord(db, k(), examId, stepUpForTests())));
    const c = await s.as(doc, (db) => consentText(db, v, planId));
    await s.as(doc, (db) => captureConsent(db, k(), { visitId: v, planId, signer: "patient", expectedHash: c.content_hash, signature: png() }));
    if (o.choose) await s.as(bc, (db) => confirmSelection(db, k(), v, { items: [{ planItemId: itemId, quantity: o.choose! }] }));
    return v;
  };
  const visits = { rani: await seen("Rani Rencana", 0), tia: await seen("Tia Paket", 3, { packaged: true }), vina: await seen("Vina Paket", 3, { packaged: true, choose: "3" }), nana: await seen("Nana Bayar", 3) };
  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people: { bc, fo, doc }, tenantId: t, branch: b, visits, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
