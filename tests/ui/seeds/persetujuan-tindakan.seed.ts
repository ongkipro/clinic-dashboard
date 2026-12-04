// HYG-AUDIT-61: in-repo seed for tests/ui/persetujuan-tindakan.spec.ts (pnpm ui:run; not part of pnpm test).
// T-054 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one WIB branch: a
// doctor (credentialed) and a nurse; a product without contraindications and a service with contraindications.
// "Sari Perlu" (adult) with a draft examination and a plan of two items, no consent; "Dewi Remaja" (16) with a plan
// and no consent; "Rina Berubah" with a consent for 20 units then the plan raised to 25 (outdated). Writes
// $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam, removePlanItem } from "../../../src/modules/clinical/exam/exam";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

function png(): Buffer {
  const b = Buffer.alloc(80);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(640, 16);
  b.writeUInt32BE(240, 20);
  return b;
}

it("seeds the T-054 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  ownerPool.on("error", () => {});
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Persetujuan Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "dr. Kepala"], ["doc", "doctor", "dr. Ayu"], ["nur", "nurse", "Rani (Perawat)"], ["fo", "fo_cashier", "Dina (FO)"]] as const) {
    const email = `${key}.t054@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const k = () => crypto.randomUUID();
  const toxin = (await as("own", (db) => publish(db, { kind: "product", code: "TOX-1" }, { name: "Toksin Botulinum", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 50_000 }, "Produk"))).versionId;
  const peelV = await as("own", (db) => publish(db, { kind: "service", code: "PEL-1" }, {
    name: "Peeling Kimia", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "peeling_chemical", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", contraindications: "Kehamilan; isotretinoin aktif", consent_template: "Saya memahami tindakan peeling kimia dan risikonya.", delegation: "Dokter",
    aftercare_text: "Hindari matahari", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (peelV.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [peelV.approvalId]));
  const peel = peelV.versionId;
  let n = 0;
  const patient = async (name: string, birth: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, $4::date, 'female', 'nik', $6, $7, 'islam', 'Karyawan', 's1', 'kawin', $5, $8, 'fo_cashier') returning id`,
      [t, `RM-${String(++n).padStart(6, "0")}`, name, birth, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), people.fo.staffId])).rows[0].id as string;
  };
  const visit = async (p: string) => (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, people.fo.staffId])).rows[0].id as string;
  const planFor = async (v: string, items: { version: string; dose?: number }[]) => {
    const { examId } = await as("doc", (db) => openExam(db, k(), v));
    const { planId } = await as("doc", (db) => createPlan(db, k(), examId, "Program Kulit", "Akne dan flek"));
    const ids: string[] = [];
    for (const [i, it2] of items.entries()) ids.push((await as("doc", (db) => addPlanItem(db, k(), examId, planId, { stage: i + 1, catalog_version_id: it2.version, qty: 1,
      ...(it2.dose ? { dose_micro: it2.dose, dose_unit: "unit" as const } : {}) }))).itemId);
    return { examId, planId, ids };
  };
  const sari = await visit(await patient("Sari Perlu", "1990-05-01"));
  await planFor(sari, [{ version: toxin, dose: 20_000_000 }, { version: peel }]);
  const minorBirth = new Date(Date.now() - 16 * 365.25 * 86_400_000).toISOString().slice(0, 10);
  const dewi = await visit(await patient("Dewi Remaja", minorBirth));
  await planFor(dewi, [{ version: toxin }]);
  const rina = await visit(await patient("Rina Berubah", "1985-02-02"));
  const r = await planFor(rina, [{ version: toxin, dose: 20_000_000 }]);
  const text = await as("doc", (db) => consentText(db, rina, r.planId));
  await as("doc", (db) => captureConsent(db, k(), { visitId: rina, planId: r.planId, signer: "patient", expectedHash: text.content_hash, signature: png() }));
  await as("doc", (db) => removePlanItem(db, k(), r.examId, r.ids[0]));
  await as("doc", (db) => addPlanItem(db, k(), r.examId, r.planId, { stage: 1, catalog_version_id: toxin, qty: 1, dose_micro: 25_000_000, dose_unit: "unit" }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b, visits: { sari, dewi, rina }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
