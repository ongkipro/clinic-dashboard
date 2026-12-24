// GAP-14: in-repo seed for tests/ui/antrean-status.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic only.
// A live clinic, one WIB branch "Cabang Kemang" with two rooms ("Ruang Periksa 1", "Ruang Tindakan 2"), the FO/cashier (a
// registrar, the board's everyday user), an owner and a facility head (catalog approval, credential verifier) and a
// credentialed doctor. One published facial service. Three patients, each at one queue state of the day:
// - "Sari Datang": no visit yet; the spec checks her in through Pasien Datang tanpa janji and calls her.
// - "Dewi Tindakan": walk-in (visit_walk_in), called to Ruang Periksa 1 (queue_call), and in treatment through the app's own
//   definer path (round 2): the doctor opens the exam, plans the facial, signs (stepUpForTests: the HYG-026 test seam, as
//   ruang.seed.ts), captures the consent, the FO bills and takes the payment, and the doctor starts the treatment (treatment_start), which sets the visit's treatment step.
// - "Maya Selesai": walk-in closed by the FO (visit_close), so her ticket is done.
// Writes $UI_OUT/seed.json. Pools through the harness's testPool (no raw pg.Pool).
import { writeFileSync } from "node:fs";
import type pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { startTreatment } from "../../../src/modules/treatment/treatment";
import { callTicket, walkIn } from "../../../src/modules/visits/queue/queue";
import { closeVisit } from "../../../src/modules/visits/visits";
import { billAndPay } from "../../support/bill";
import { stepUpForTests } from "../../support/step-up";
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

it("seeds the antrean status browser check", { timeout: 300_000 }, async () => {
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
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Antrean Status Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  const room = async (name: string, kind: string) =>
    (await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, $3, $4) returning id`, [t, b, name, kind])).rows[0].id as string;
  const periksa = await room("Ruang Periksa 1", "consultation");
  await room("Ruang Tindakan 2", "treatment");
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["fo", "fo_cashier", "Rina Kasir"], ["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "Dr. Penanggung Jawab"], ["doc", "doctor", "dr. Maya"]] as const) {
    const email = `${key}.antrean-status@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role !== "owner") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id, role };
  }
  // The signing doctor needs an enrolled factor (record_sign) and verified STR + SIP (as ruang.seed.ts).
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  for (const [kind, br] of [["str", null], ["sip", b]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t, people.doc.staffId, kind, `UI-AS-${kind}`, br, br ? "2099-12-31" : null, people.own.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, people.fh.staffId]);
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].role === "owner" ? undefined : b }), fn);
  const k = () => crypto.randomUUID();
  const facial = await as("own", (db) => publish(db, { kind: "service", code: "UI-AS-FAC" }, {
    name: "Facial Hidrasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan Facial Hidrasi.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (facial.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [facial.approvalId]));
  // An adult with a (synthetic, placeholder-envelope) NIK, as ruang.seed.ts: the patient signs her own consent (a guardian-route
  // identity would need a guardian signer).
  const patient = async (mrn: string, name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1991-02-03', 'female', 'nik', $6, $7, 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
      [t, mrn, name, b, people.fo.staffId, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  };
  await patient("RM-000001", "Sari Datang");
  const dewi = await patient("RM-000002", "Dewi Tindakan");
  const maya = await patient("RM-000003", "Maya Selesai");

  // Maya first (number 001, then done), Dewi second (002, called and in treatment); Sari gets 003 in the browser.
  const m = await as("fo", (db) => walkIn(db, k(), maya, null));
  await as("fo", (db) => closeVisit(db, k(), m.visitId));
  const d = await as("fo", (db) => walkIn(db, k(), dewi, null));
  const ticket = (await h.admin.query(`select id from queue_tickets where tenant_id = $1 and visit_id = $2`, [t, d.visitId])).rows[0].id as string;
  await as("fo", (db) => callTicket(db, k(), ticket, periksa));
  const { examId } = await as("doc", (db) => openExam(db, k(), d.visitId));
  const { planId } = await as("doc", (db) => createPlan(db, k(), examId, "Program Kulit", "Kondisi uji"));
  const { itemId } = await as("doc", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: facial.versionId, qty: 1 }));
  await as("doc", (db) => signRecord(db, k(), examId, stepUpForTests()));
  const tx = await as("doc", (db) => consentText(db, d.visitId, planId));
  await as("doc", (db) => captureConsent(db, k(), { visitId: d.visitId, planId, signer: "patient", expectedHash: tx.content_hash, signature: png() }));
  await billAndPay(h.admin, (fn) => as("fo", fn), d.visitId, [itemId]); // paid before it starts (0188)
  await as("doc", (db) => startTreatment(db, k(), d.visitId, { planItemId: itemId, performerId: people.doc.staffId, identityConfirmed: true }));
  const state = (await h.admin.query(`select treatment from visits where tenant_id = $1 and id = $2`, [t, d.visitId])).rows[0].treatment as string;
  if (state !== "in_progress") throw new Error(`treatment_start left the visit's treatment step at ${state}`);

  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, email: people.fo.email, tenantId: t, branch: b, authUrl, appUrl, db: h.dbName,
    sari: { name: "Sari Datang" }, dewi: { name: "Dewi Tindakan", number: d.number }, maya: { name: "Maya Selesai", number: m.number },
  }));
  await pool.end();
  await appPool.end();
});
