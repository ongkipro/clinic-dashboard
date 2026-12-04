// HYG-AUDIT-61: in-repo seed for tests/ui/permintaan.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 8 copy of /data/tmp/clinic-dashboard/t056-ui/seed.test.ts: signRecord now verifies a real step-up, so the seed uses stepUpForTests().
// T-056 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one WIB branch: a doctor
// (TOTP), a second doctor, a nurse, a BC and an FO. Two products. "Sari Tambah": a signed examination with a plan of
// one toxin item and an active consent (the nurse will propose an addition, the doctor approves). "Rina Tunggu": a
// pending substitution by the nurse. "Dewi Sendiri": a pending addition by the doctor himself (self-decision blocked).
// Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { stepUpForTests } from "../../support/step-up";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { createRequest } from "../../../src/modules/clinical/requests/requests";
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

it("seeds the T-056 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Permintaan Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["doc", "doctor", "dr. Ayu"], ["doc2", "doctor", "dr. Budi"], ["nur", "nurse", "Rani (Perawat)"],
    ["bc", "bc", "Sinta (BC)"], ["fo", "fo_cashier", "Dina (FO)"]] as const) {
    const email = `${key}.t056@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const k = () => crypto.randomUUID();
  const prod = async (c: string, name: string, price: number) => (await as("own", (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price }, "Produk"))).versionId;
  const toxin = await prod("TOX-1", "Toksin Botulinum", 50_000);
  const filler = await prod("FIL-1", "Filler Asam Hialuronat", 300_000);
  let n = 0;
  const patient = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1990-05-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $4, $7, 'fo_cashier') returning id`,
      [t, `RM-${String(++n).padStart(6, "0")}`, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), people.fo.staffId])).rows[0].id as string;
  };
  const visit = async (p: string) => (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, people.fo.staffId])).rows[0].id as string;
  // The doctor's factor on for signing server-side, cleared again so the browser sign-in enrols it (T-058 lesson).
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  const planned = async (name: string) => {
    const v = await visit(await patient(name));
    const { examId } = await as("doc", (db) => openExam(db, k(), v));
    const { planId } = await as("doc", (db) => createPlan(db, k(), examId, "Program Kulit", "Akne dan flek"));
    const { itemId } = await as("doc", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: toxin, qty: 1, dose_micro: 20_000_000, dose_unit: "unit" }));
    await as("doc", (db) => signRecord(db, k(), examId, stepUpForTests()));
    const tx = await as("doc", (db) => consentText(db, v, planId));
    await as("doc", (db) => captureConsent(db, k(), { visitId: v, planId, signer: "patient", expectedHash: tx.content_hash, signature: png() }));
    return { v, planId, itemId };
  };
  const sari = await planned("Sari Tambah");
  const rina = await planned("Rina Tunggu");
  const dewi = await planned("Dewi Sendiri");
  await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [people.doc.acc]);
  const rinaReq = (await as("nur", (db) => createRequest(db, k(), rina.v, { kind: "substitution", planId: rina.planId, targetItemId: rina.itemId, catalogVersionId: filler,
    stage: 1, qty: 1, doseMicro: 1_000_000, doseUnit: "ml", reason: "Pasien memilih filler" }))).requestId;
  const dewiReq = (await as("doc", (db) => createRequest(db, k(), dewi.v, { kind: "addition", planId: dewi.planId, catalogVersionId: filler, stage: 2, qty: 1, reason: "Usulan dokter sendiri" }))).requestId;
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b, visits: { sari: sari.v, rina: rina.v, dewi: dewi.v },
    requests: { rina: rinaReq, dewi: dewiReq }, plans: { sari: sari.planId }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
