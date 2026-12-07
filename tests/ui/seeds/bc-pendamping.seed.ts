// HYG-AUDIT-44: in-repo seed for tests/ui/bc-pendamping.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only).
// A live clinic with one branch: an owner (tenant-wide), a manager, an FO/cashier, a doctor and three BCs at the branch; "Rina
// Pendamping" with an open visit today, an examination and an active care plan "Program Jerawat" whose guiding BC is Ayu BC
// (assigned by the FO: the first assignment applies at once, guiding_bc_assign). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { assignGuidingBc } from "../../../src/modules/commission/commission";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the HYG-AUDIT-44 browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  s.ownerPool.on("error", () => {});
  const t = await s.clinic("PT Klinik Pendamping Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const mail = (k: string) => `${k}.w30bc@klinik-sintetis.test`;
  const people = {
    own: await s.person(t, mail("own"), "Ibu Pemilik", ["owner"]),
    mgr: await s.person(t, mail("mgr"), "Budi Manajer", ["manager"], [b1]),
    fo: await s.person(t, mail("fo"), "Rina Kasir", ["fo_cashier"], [b1]),
    doc: await s.person(t, mail("doc"), "dr. Sekar", ["doctor"], [b1]),
    bc: await s.person(t, mail("bc"), "Ayu BC", ["bc"], [b1]),
    bc2: await s.person(t, mail("bc2"), "Rani BC", ["bc"], [b1]),
    bc3: await s.person(t, mail("bc3"), "Sinta BC", ["bc"], [b1]),
  };
  const patient = (await s.h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000044', 'Rina Pendamping', '1992-03-04', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [t, b1, people.fo.staffId])).rows[0].id as string;
  const visit = (await s.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b1, patient, people.fo.staffId])).rows[0].id as string;
  const exam = (await s.ownerPool.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id) values ($1, $2, $3, $4, $5) returning id`,
    [t, b1, visit, patient, people.doc.staffId])).rows[0].id as string;
  const plan = (await s.ownerPool.query(`insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id, created_by)
      values ($1, $2, $3, 'Program Jerawat', 'Kondisi sintetis', $4, $5) returning id`, [t, b1, patient, exam, people.doc.staffId])).rows[0].id as string;
  await s.as(people.fo, (db) => assignGuidingBc(db, crypto.randomUUID(), plan, people.bc.staffId));
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({
    password: PASSWORD, people: Object.fromEntries(Object.entries(people).map(([k, p]) => [k, { email: p.email, staffId: p.staffId }])),
    tenantId: t, branch: b1, patient, visit, plan, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName,
  }));
  await s.close();
});
