// HYG-AUDIT-61: in-repo seed for tests/ui/kampanye.spec.ts (pnpm ui:run; not part of pnpm test).
// T-100 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with two branches; owner, Admin Pusat, marketing,
// an auditor, a Kemang FO; a mock WABA with a promotional template; patients with and without marketing consent; one segment ("Perempuan
// Kemang") and two campaigns (one scheduled to that segment, one draft). The Q-15 counsel evidence is NOT approved (Scenario PR-94: sending
// locked). Writes $UI_OUT/seed.json.
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { saveSegment, scheduleCampaign } from "../../../src/modules/crm/campaigns/campaigns";
import { saveCampaign } from "../../../src/modules/crm/leads/leads";
import { RECORDED_TEMPLATES } from "../../../src/modules/messaging/inbox/fixtures";
import { syncTemplates } from "../../../src/modules/messaging/inbox/inbox";
import { mockInboxPort } from "../../../src/modules/messaging/inbox/mock";
import type { RemoteTemplate } from "../../../src/modules/messaging/inbox/port";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { grantConsent, publishConsentText } from "../../../src/modules/patients/consents/consents";
import { createHarness, testPool } from "../../rls/harness";

const TEMPLATES: RemoteTemplate[] = [...RECORDED_TEMPLATES,
  { name: "promo_kampanye", language: "id", category: "marketing", status: "approved", body: "Halo {{1}}, ada kabar baru dari {{2}}.", paramCount: 2 }];

it("seeds the T-100 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const kek = Buffer.from(readFileSync(process.env.KEK_FILE!, "utf8").split("\n")[0].split(":")[1], "base64");
  setKekRingForTests({ current: 1, keys: new Map([[1, kek]]) });
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 3 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Kampanye Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji 1') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BTR", "Cabang Bintaro");
  const WIDE = ["owner", "admin_pusat", "marketing", "auditor"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string; branch?: string }> = {};
  for (const [key, role, name, b] of [["own", "owner", "Ibu Pemilik", null], ["ap", "admin_pusat", "Andi Admin Pusat", null], ["mk", "marketing", "Dewi Marketing", null],
    ["au", "auditor", "Auditor Internal", null], ["fo", "fo_cashier", "Rina Kasir", b1]] as const) {
    const email = `${key}.t100@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b! });
    people[key] = { email, staffId, acc: u.id, role, branch: b ?? undefined };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].branch }), fn);
  const k = () => crypto.randomUUID();
  const g = mockWabaGraphPort();
  const { wabaId } = await as("own", (db) => startWabaSignup(db, k(), { onboardingChannel: "cloud_api" }));
  await as("own", (db) => completeWabaSignup(db, wabaId, "code-verified" as never, { port: g }));
  await as("own", (db) => addWaNumber(db, k(), wabaId, { branchId: b1, phoneNumber: "+6281299900001", phoneNumberId: "990000000001" }, { port: g }));
  await as("own", (db) => syncTemplates(db, { port: { ...mockInboxPort(), fetchTemplates: async () => TEMPLATES.map((x) => ({ ...x })) } }));
  const tpl = (await h.admin.query(`select id from wa_templates where tenant_id = $1 and name = 'promo_kampanye'`, [t])).rows[0].id as string;
  const text = (await as("own", (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Saya setuju menerima promosi klinik." }))).id;
  let seq = 0;
  const patient = async (name: string, sex: "female" | "male", consent: boolean) => {
    const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
         education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-06-15', $3, 'newborn_via_guardian', 'Fixture sintetis',
         'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`, [t, name, sex, b1, people.fo.staffId])).rows[0].id as string;
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, id, `+62856${String(10000000 + ++seq)}`]);
    if (consent) await as("fo", (db) => grantConsent(db, k(), { patientId: id, purpose: "marketing_wa", textId: text, channel: "in_person" }));
    return id;
  };
  await patient("Sari Pasien Sintetis", "female", true);
  await patient("Maya Pasien Sintetis", "female", true);
  await patient("Lina Tanpa Persetujuan", "female", false);
  await patient("Budi Pasien Sintetis", "male", true);
  const seg = (await as("mk", (db) => saveSegment(db, k(), { name: "Perempuan Kemang", rules: { branch_id: b1, sex: "female" } }))).segmentId;
  const c1 = (await as("mk", (db) => saveCampaign(db, k(), { name: "Promo Akhir Tahun", code: "promo-akhir-tahun", channel: "whatsapp" }))).campaignId;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + 3 * 86_400_000));
  await as("mk", (db) => scheduleCampaign(db, k(), c1, { segmentId: seg, templateId: tpl, scheduledFor: day }));
  const c2 = (await as("mk", (db) => saveCampaign(db, k(), { name: "Sapaan Pelanggan Lama", code: "sapaan-lama", channel: "whatsapp" }))).campaignId;
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, segment: seg, campaigns: { scheduled: c1, draft: c2 }, day,
    authUrl, appUrl, db: h.dbName }));
  setKekRingForTests(undefined);
  await pool.end();
  await appPool.end();
});
