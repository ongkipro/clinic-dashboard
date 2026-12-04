// HYG-AUDIT-61: in-repo seed for tests/ui/pasien-list.spec.ts (pnpm ui:run; not part of pnpm test).
// T-041 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with one WIB
// branch: FO, marketing, purchasing, the Owner; a consultation room and service; "Rina Telepon" (+62812
// 7700 1122) with an open visit; 55 "Halaman Pasien" rows for pagination; "Sinta Promo" with a WhatsApp
// promo consent (marketing's list). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { setServices, upsertRoom } from "../../../src/modules/org/branches/branches";
import { grantConsent, publishConsentText } from "../../../src/modules/patients/consents/consents";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { checkIn } from "../../../src/modules/visits/visits";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-041 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Daftar Sintetis', 'emkm')`, [t]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name] of [["owner", "owner", "Owner Sintetis"], ["fo", "fo_cashier", "FO Sintetis"], ["fh", "facility_head", "dr. Penanggung Jawab"],
    ["doc", "doctor", "dr. Ayu"], ["mk", "marketing", "Marketing Sintetis"], ["pu", "purchasing", "Pembelian Sintetis"]] as const) {
    const email = `${key}.t041@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (["fo_cashier", "facility_head", "doctor"].includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
    people[key] = { email, staffId, acc: u.id };
  }
  const as = async <R>(key: string, role: "owner" | "fo_cashier" | "facility_head", fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: role, activeBranchId: role === "owner" ? undefined : b }), fn);
  await as("owner", "owner", (db) => upsertRoom(db, b, { name: "Ruang Konsul 1", kind: "consultation" }));
  const v = await as("owner", "owner", (db) => publish(db, { kind: "service", code: "KONSUL" }, {
    name: "Konsultasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 150_000, category: "consultation",
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "I", contraindications: "K", consent_template: "T", delegation: "Dokter",
    aftercare_text: "A", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as("fh", "facility_head", (db) => decideApproval(db, v.approvalId!, true));
  await as("owner", "owner", (db) => setServices(db, b, [v.itemId]));
  let n = 0;
  const mk = async (name: string, phone: string) => {
    const id = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
      [t, `RM-${String(++n).padStart(6, "0")}`, name, b, people.fo.staffId],
    )).rows[0].id as string;
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, id, phone]);
    return id;
  };
  const rina = await mk("Rina Telepon", "+6281277001122");
  for (let i = 0; i < 55; i++) await mk(`Halaman Pasien ${String(i).padStart(2, "0")}`, `+62813000${String(i).padStart(4, "0")}`);
  const sinta = await mk("Sinta Promo", "+6281288990011");
  const s0 = new Date(Math.floor(Date.now() / 900_000) * 900_000);
  await h.admin.query(`alter table appointments disable trigger appointments_guard`);
  let ap: string;
  try {
    ap = (await h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $8, 'fo_cashier') returning id`,
      [t, b, rina, v.versionId, people.doc.staffId, s0, new Date(s0.getTime() + 30 * 60_000), people.fo.staffId],
    )).rows[0].id as string;
  } finally {
    await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
  }
  await as("fo", "fo_cashier", (db) => checkIn(db, crypto.randomUUID(), ap));
  const wa = await as("owner", "owner", (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Saya setuju menerima promo WhatsApp." }));
  await as("fo", "fo_cashier", (db) => grantConsent(db, crypto.randomUUID(), { patientId: sinta, purpose: "marketing_wa", textId: wa.id, channel: "whatsapp" }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
