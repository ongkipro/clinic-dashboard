// HYG-AUDIT-61: in-repo seed for tests/ui/lead.spec.ts (pnpm ui:run; not part of pnpm test).
// T-092 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with two branches; owner, central CS, a Kemang BC, a
// Bintaro manager, marketing, an auditor, a Kemang FO and a doctor; a campaign; five leads at Kemang: "Rina" (new, unassigned), "Budi"
// (contacted), "Citra" arrived with an issued unpaid invoice (Scenario PR-29: converted refused), "Dewi" arrived with a paid invoice
// (converts), "Eka" (new, to be lost). Writes $UI_OUT/seed.json. The server shares the KEK (the sealed contact names derive from it).
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { createLead, saveCampaign, setLeadStage } from "../../../src/modules/crm/leads/leads";
import { saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-092 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Lead Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji 1') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BTR", "Cabang Bintaro");
  const WIDE = ["owner", "auditor", "marketing", "central_cs"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string; branch?: string }> = {};
  for (const [key, role, name, b] of [["own", "owner", "Ibu Pemilik", null], ["cs", "central_cs", "Nia CS", null], ["bc", "bc", "Bella BC", b1],
    ["mgr2", "manager", "Mira Manajer Bintaro", b2], ["mk", "marketing", "Dewi Marketing", null], ["au", "auditor", "Tari Auditor", null],
    ["fo", "fo_cashier", "Rina Kasir", b1], ["doc", "doctor", "dr. Sinta", b1], ["fh", "facility_head", "Kepala Fasilitas", b1], ["ph", "pharmacist", "Apoteker", b1]] as const) {
    const email = `${key}.t092@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b! });
    people[key] = { email, staffId, acc: u.id, role, branch: b ?? undefined };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].branch }), fn);
  const k = () => crypto.randomUUID();
  // catalog: a service (for the appointment) and a product (the invoice line)
  const f = await as("own", (db) => publish(db, { kind: "service", code: "UI-FAC" }, {
    name: "Facial Glow", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan Facial Glow.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (f.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));
  const serum = (await as("own", (db) => publish(db, { kind: "product", code: "UI-SRM" }, { name: "Serum Glow", tax_category: "non_object", tax_basis: "Barang", normal_price: 250_000 } as never, "Produk"))).itemId;
  await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const { campaignId } = await as("mk", (db) => saveCampaign(db, k(), { name: "Promo Glow November", code: "glow-nov", channel: "instagram" }));
  const patient = async (name: string) => (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', substr(md5(random()::text) || md5(random()::text), 1, 43),
       'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [t, name, b1, people.fo.staffId])).rows[0].id as string;
  // arrived: a live appointment, then check-in (the appointment arrives, the visit opens)
  const arrive = async (pt: string) => {
    await h.admin.query(`alter table appointments disable trigger appointments_guard`);
    let apt: string;
    try {
      apt = (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, now() + interval '1 hour', now() + interval '90 minutes', 'booked', 'phone', $5, 'fo_cashier') returning id`, [t, b1, pt, f.versionId, people.doc.staffId])).rows[0].id as string;
      return apt;
    } finally {
      await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
    }
  };
  const checkIn = async (pt: string, apt: string) => {
    await h.admin.query(`alter table appointments disable trigger appointments_guard`);
    try {
      await h.admin.query(`update appointments set state = 'arrived', state_changed_at = now(), state_changed_by = $2 where id = $1`, [apt, people.fo.staffId]);
    } finally {
      await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
    }
    return (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, appointment_id, kind, checked_in_by) values ($1, $2, $3, $4, 'booked', $5) returning id`,
      [t, b1, pt, apt, people.fo.staffId])).rows[0].id as string;
  };
  const toArrived = async (name: string, contact: string, paid: boolean) => {
    const pt = await patient(name);
    const { leadId } = await as("cs", (db) => createLead(db, k(), { source: "instagram", patientId: pt, branchId: b1, campaignId, contactName: contact }));
    await as("cs", (db) => setLeadStage(db, k(), leadId, { to: "contacted" }));
    const apt = await arrive(pt);
    await as("cs", (db) => setLeadStage(db, k(), leadId, { to: "booked" }));
    const v = await checkIn(pt, apt);
    await as("cs", (db) => setLeadStage(db, k(), leadId, { to: "arrived" }));
    const { invoiceId } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: pt, visitId: v }));
    await as("fo", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    if (paid) await as("fo", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 250_000, cashTendered: 250_000 }]));
    return leadId;
  };
  const rina = (await as("cs", (db) => createLead(db, k(), { source: "phone", branchId: b1, contactName: "Rina Sintetis", contactPhone: "+6281300000101" }))).leadId;
  const budi = (await as("cs", (db) => createLead(db, k(), { source: "website", branchId: b1, contactName: "Budi Sintetis" }))).leadId;
  await as("cs", (db) => setLeadStage(db, k(), budi, { to: "contacted" }));
  const citra = await toArrived("Citra Pasien Sintetis", "Citra Sintetis", false);
  const dewi = await toArrived("Dewi Pasien Sintetis", "Dewi Sintetis", true);
  // a registered patient for Rina, without an appointment (Cocokkan Pasien, then booking waits for an appointment)
  await patient("Rina Pasien Sintetis");
  const eka = (await as("cs", (db) => createLead(db, k(), { source: "referral", branchId: b1, contactName: "Eka Sintetis" }))).leadId;
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, leads: { rina, budi, citra, dewi, eka }, campaignId, authUrl, appUrl, db: h.dbName }));
  setKekRingForTests(undefined);
  await pool.end();
  await appPool.end();
});
