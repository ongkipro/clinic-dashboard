// HYG-AUDIT-61: in-repo seed for tests/ui/situs.spec.ts and tests/ui/situs-dokter.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 18 (HYG-AUDIT-10) copy of situs.seed.test.ts: the same published synthetic site (no hero photo, no logo yet); situs.spec.ts uploads both.
// HYG-AUDIT-48 wave 11 browser seed (synthetic) for tests/ui/situs.spec.ts (T-123); the original T-123 seed no longer exists.
// Built from public-booking.seed.test.ts: one live tenant "Klinik Situs Sintetis", one published branch, approved Q-15 counsel,
// two published services, published site. Adds what situs.spec.ts checks never leaks to the public pages: a hidden price note
// (publishPrice false), an active promo code and a branch closure with a reason. The owner signs in with a password (no 2FA yet;
// the spec enrols it). specEnv.APP_BASE = the app base the runner serves. Writes $UI_OUT/seed.json.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { createAuth } from "../../../src/auth/server";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createPromoCode } from "../../../src/modules/promo/promo";
import { approvePublicWebReview, getPublicWebReviewSource, publishPublicSite, savePublicWebField, saveSiteSettings } from "../../../src/modules/public-site";
import { createHarness, testPool } from "../../rls/harness";

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
function nextMonday(): string {
  const d = new Date(Date.now() + 7 * 3600_000);
  d.setUTCDate(d.getUTCDate() + 2);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

it("seeds the situs browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const h = await createHarness();
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const app = await openAppPool({ connectionString: appUrl, max: 4 });
  const authPool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const auth = createAuth({ pool: authPool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(app) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerEmail = "owner.situs-w11@klinik-sintetis.test";
  const hiddenPriceNote = "CATATAN_HARGA_RAHASIA_W11", promoCode = "RAHASIAW11", closureSecret = "ALASAN_TUTUP_RAHASIA_W11";
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const slug = "klinik-situs-sintetis", branchSlug = "kmg", slotDate = nextMonday();
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Situs Sintetis', 'emkm')`, [tenantId]);
  const branchId = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address, whatsapp_number, publish_from)
    values ($1, $2, 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1, Jakarta', '+6281234567890', clock_timestamp() - interval '1 day') returning id`, [tenantId, branchSlug])).rows[0].id as string;
  await h.admin.query(`insert into branch_hours (tenant_id, branch_id, weekday, opens, closes) values ($1, $2, 1, '09:00', '17:00')`, [tenantId, branchId]);
  let n = 0;
  let ownerAcc = "";
  const staff = async (role: "owner" | "therapist", scoped: boolean) => {
    const acc = role === "owner" ? (await auth.createStaffAccount({ email: ownerEmail, name: "Owner Situs Sintetis", password })).id
      : (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`, [`${role} sintetis`, `${role}-${++n}@pubbook-sintetis.test`])).rows[0].id as string;
    if (role === "owner") ownerAcc = acc;
    const { staffId } = await createMembership(ownerPool, { tenantId, accountId: acc, displayName: `${role} sintetis` });
    const c = await ownerPool.connect();
    try { const rid = await assignRole(c, { tenantId, staffId, role }); if (scoped) await assignBranch(c, { tenantId, staffRoleId: rid, branchId }); } finally { c.release(); }
    return staffId;
  };
  const owner = await staff("owner", false);
  const therapist = await staff("therapist", true);
  // situs-dokter.spec.ts: a doctor who signs in and consents for themselves (PR-66); the site starts with the Dokter section off.
  const doctorEmail = "dokter.situs@klinik-sintetis.test", doctorName = "dr. Nadia Sintetis";
  const doctorAcc = (await auth.createStaffAccount({ email: doctorEmail, name: doctorName, password })).id;
  const { staffId: doctorId } = await createMembership(ownerPool, { tenantId, accountId: doctorAcc, displayName: doctorName });
  const dc = await ownerPool.connect();
  try { const rid = await assignRole(dc, { tenantId, staffId: doctorId, role: "doctor" }); await assignBranch(dc, { tenantId, staffRoleId: rid, branchId }); } finally { dc.release(); }
  await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind, is_active) values ($1, $2, 'Ruang Perawatan 1', 'treatment', true)`, [tenantId, branchId]);
  await h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4::date, '09:00', '17:00', 'work', $5)`, [tenantId, branchId, therapist, slotDate, owner]);
  const pdf = Buffer.from("%PDF-1.4 counsel sintetis");
  const ev = (await h.admin.query(`insert into evidence_items (tenant_id, obligation_key, state, valid_until) values ($1, 'public_site_counsel', 'approved', '2030-12-31') returning id`, [tenantId])).rows[0].id;
  const evf = (await h.admin.query(`insert into evidence_files (tenant_id, item_id, version, file_name, media_type, size_bytes, sha256, content, expert_name, document_date, uploaded_by, uploaded_as, uploaded_name)
    values ($1, $2, 1, 'counsel.pdf', 'application/pdf', $3, $4, $5, 'Konsultan Hukum', '2026-11-20', $6, 'owner', 'Owner') returning id`, [tenantId, ev, pdf.byteLength, sha256(pdf), pdf, owner])).rows[0].id;
  await h.admin.query(`insert into evidence_approvals (tenant_id, item_id, file_id, decision, valid_until, decided_by, decided_as, decided_name) values ($1, $2, $3, 'approved', '2030-12-31', $4, 'owner', 'Owner')`, [tenantId, ev, evf, owner]);
  const service = async (code: string, name: string, pubSlug: string, dp: boolean, dpAmount: number | null) => {
    const itemId = (await h.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', $2, $3) returning id`, [tenantId, code, owner])).rows[0].id as string;
    const verId = (await h.admin.query(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, category, treatment_min, online_bookable, booking_dp_enabled, booking_dp_amount, contraindications, reason, created_by, created_as)
      values ($1, $2, 1, 'active', $3, 'taxable_service', 'Jasa estetika', 450000, 'facial', 45, true, $4, $5, 'Hindari saat luka terbuka.', 'Seed', $6, 'owner') returning id`, [tenantId, itemId, name, dp, dpAmount, owner])).rows[0].id;
    await h.admin.query(`insert into branch_services (tenant_id, branch_id, item_id) values ($1, $2, $3)`, [tenantId, branchId, itemId]);
    await h.admin.query(`insert into service_resources (tenant_id, version_id, kind, code, required) values ($1, $2, 'room', 'treatment', true)`, [tenantId, verId]);
    await h.admin.query(`insert into service_staff_eligibility (tenant_id, version_id, role, mode) values ($1, $2, 'therapist', 'performs')`, [tenantId, verId]);
    return { itemId, pubSlug };
  };
  const s1 = await service("FAC-1", "Facial Oksigen", "facial-oksigen", false, null);
  const s2 = await service("PEE-1", "Peeling Medis", "peeling-medis", true, 150_000);
  await withTenantContext(app, { tenantId, staffId: owner, roles: ["owner"], allowedBranchIds: "*" } as never, async (db) => {
    await saveSiteSettings(db, { slug, brandName: "Klinik Situs Sintetis", accentHex: "#007AFF", oneLine: "Perawatan berbasis evaluasi dokter.", showTreatments: true, showBranches: true, showDoctors: false, tariffListAllowed: false });
    for (const s of [s1, s2]) {
      await savePublicWebField(db, { itemId: s.itemId, publicSlug: s.pubSlug, published: true, publishPrice: false, priceNote: hiddenPriceNote, purpose: "Membantu membersihkan pori dan menjaga kelembapan kulit.", performedBy: "Terapis terlatih di bawah pengawasan dokter" });
      const src = await getPublicWebReviewSource(db, s.itemId);
      await approvePublicWebReview(db, s.itemId, { version: src.activeVersion, artifactSha256: src.artifactSha256 });
    }
    const pub = await publishPublicSite(db);
    if (!pub.ok) throw new Error(`publish failed: ${pub.reason}`);
  });
  // The owner opted in to the daily summary (SET-37): the screen must still say that nothing sends it.
  await h.admin.query(`insert into setting_versions (tenant_id, key, value, effective_from, state, changed_by, changed_as, changed_name, reason)
    values ($1, 'SET-37', '{"ringkasan":"20:00","penerima":["owner"]}'::jsonb, '2026-01-01', 'active', $2, 'owner', 'owner sintetis', 'Ringkasan harian')`, [tenantId, owner]);
  await h.admin.query(`insert into branch_closures (tenant_id, branch_id, closed_on, reason, created_by) values ($1, $2, $3::date, $4, $5)`, [tenantId, branchId, slotDate, closureSecret, owner]);
  const ctx = await resolveContext(app, ownerAcc, { tenantId, actingRole: "owner" });
  await withTenantContext(app, ctx, (db) => createPromoCode(db, crypto.randomUUID(), promoCode, 50, {
    validFrom: "2026-01-01", validTo: "2030-12-31", discountKind: "percent", discountValue: 10, itemIds: [s1.itemId] }));
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ password, ownerEmail, doctorEmail, doctorName, doctorId, slug, treatmentSlug: "facial-oksigen", branchSlug, hiddenPriceNote, promoCode, closureSecret,
    tenantId, appUrl, authUrl, db: h.dbName, specEnv: { APP_BASE: process.env.UI_BASE } }));
  await app.end(); await authPool.end(); await ownerPool.end();
});
