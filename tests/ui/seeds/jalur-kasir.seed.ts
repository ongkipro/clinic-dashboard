// Seed of tests/ui/jalur-kasir.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only). One live clinic, one branch, the consultation fee
// on (SET-6). Ayu Paket: signed, a package and a facial in the plan. Budi Pulang: signed, a facial in the plan he does not buy. Citra Periksa: still
// with the doctor (the examination is a draft). Dewi Berubah: signed, three treatments in the plan (tests/ui/ubah-pilihan.spec.ts).
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { setPackageContents } from "../../../src/modules/packages/packages";
import { changeSetting } from "../../../src/modules/settings/settings";
import { stepUpForTests } from "../../support/step-up";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the cashier path browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const q = (sql: string, args: unknown[] = []) => s.h.admin.query(sql, args);
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Jalur Sintetis");
  const b = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "own.jalur@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const staff = (key: string, name: string, role: "facility_head" | "doctor" | "bc" | "fo_cashier") => s.person(t, `${key}.jalur@klinik-sintetis.test`, name, [role], [b]);
  const fh = await staff("fh", "dr. Penanggung Jawab", "facility_head");
  const doc = await staff("doc", "dr. Maya", "doctor");
  const bc = await staff("bc", "Bela Pendamping", "bc");
  const fo = await staff("fo", "Lina Front Office", "fo_cashier");
  const service = async (code: string, name: string, category: string, price: number) => {
    const v = await s.as(own, (db) => publish(db, { kind: "service", code }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await s.as(fh, (db) => decideApproval(db, v.approvalId!, true));
    return v;
  };
  const facial = await service("JK-FAC", "Facial Hidrasi", "facial", 250_000);
  const peel = await service("JK-PEL", "Peeling Ringan", "facial", 400_000);
  const mask = await service("JK-MSK", "Masker Kolagen", "facial", 150_000);
  await service("JK-KON", "Konsultasi Dokter", "consultation", 150_000);
  const pack = await s.as(own, (db) => publish(db, { kind: "package", code: "JK-PKT" }, { name: "Paket Glow 5x", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_250_000, installments_allowed: true } as never, "Paket baru"));
  await s.as(own, (db) => setPackageContents(db, k(), pack.versionId, [{ serviceItemId: facial.itemId, count: 5 }]));
  await s.as(own, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" } as never));

  const seen = async (name: string, versions: string[], sign = true) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const p = (await q(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-14', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3, $6, 'fo_cashier') returning id`,
      [t, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), fo.staffId])).rows[0].id as string;
    const v = (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, fo.staffId])).rows[0].id as string;
    const { examId } = await s.as(doc, (db) => openExam(db, k(), v));
    const { planId } = await s.as(doc, (db) => createPlan(db, k(), examId, "Program Kulit", "Kulit kusam"));
    for (const ver of versions) await s.as(doc, (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }));
    if (sign) await s.withSecondFactor(doc, () => s.as(doc, (db) => signRecord(db, k(), examId, stepUpForTests())));
    return v;
  };
  const visits = { ayu: await seen("Ayu Paket", [pack.versionId, facial.versionId]), budi: await seen("Budi Pulang", [facial.versionId]), citra: await seen("Citra Periksa", [], false), dewi: await seen("Dewi Berubah", [facial.versionId, peel.versionId, mask.versionId]) };

  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people: { bc, fo, doc }, tenantId: t, branch: b, visits, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
