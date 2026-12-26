// HYG-AUDIT-61: in-repo seed for tests/ui/otomasi.spec.ts (pnpm ui:run; not part of pnpm test).
// T-097 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with two branches; owner, Admin Pusat, marketing,
// a Kemang facility head, a Bintaro manager, a Kemang FO, a doctor and a pharmacist; a mock WABA with the automation templates; two
// services ("Facial Glow" with an active aftercare text, "Peeling Ringan" pending clinical review). The real scan (automation_scan at
// today 09:00 WIB) writes the log: "Sari" already has two automated messages today and a visit closed 7 days ago → kepuasan is capped to
// tomorrow (Scenario PR-94); "Tono" has no phone → kepuasan skipped. Writes $UI_OUT/seed.json.
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { publish } from "../../../src/modules/catalog/catalog";
import { runAutomationScan } from "../../../src/modules/crm/automation/automation";
import { RECORDED_TEMPLATES } from "../../../src/modules/messaging/inbox/fixtures";
import { syncTemplates } from "../../../src/modules/messaging/inbox/inbox";
import { mockInboxPort } from "../../../src/modules/messaging/inbox/mock";
import type { RemoteTemplate } from "../../../src/modules/messaging/inbox/port";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

const TEMPLATES: RemoteTemplate[] = [...RECORDED_TEMPLATES,
  { name: "tindak_lanjut_perawatan", language: "id", category: "utility", status: "approved", body: "Halo {{1}}, kami ingin tahu kabar Anda setelah kunjungan di {{2}}.", paramCount: 2 },
  { name: "survei_kunjungan", language: "id", category: "utility", status: "approved", body: "Halo {{1}}, bagaimana kunjungan Anda di {{2}} pada {{3}}?", paramCount: 3 },
  { name: "isi_ulang_produk", language: "id", category: "marketing", status: "approved", body: "Halo {{1}}, saatnya isi ulang produk Anda di {{2}}.", paramCount: 2 },
  { name: "sapaan_ulang_tahun", language: "id", category: "marketing", status: "approved", body: "Selamat ulang tahun, {{1}}! Salam dari {{2}}.", paramCount: 2 }];

it("seeds the T-097 browser check", { timeout: 300_000 }, async () => {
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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Otomasi Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji 1') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BTR", "Cabang Bintaro");
  const WIDE = ["owner", "admin_pusat", "marketing"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string; branch?: string }> = {};
  for (const [key, role, name, b] of [["own", "owner", "Ibu Pemilik", null], ["ap", "admin_pusat", "Andi Admin Pusat", null], ["mk", "marketing", "Dewi Marketing", null],
    ["fh", "facility_head", "Kepala Fasilitas", b1], ["mgr2", "manager", "Mira Manajer Bintaro", b2], ["fo", "fo_cashier", "Rina Kasir", b1],
    ["doc", "doctor", "dr. Sinta", b1], ["ph", "pharmacist", "Apoteker", b1]] as const) {
    const email = `${key}.t097@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b! });
    people[key] = { email, staffId, acc: u.id, role, branch: b ?? undefined };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].branch }), fn);
  const k = () => crypto.randomUUID();
  // services: Facial Glow (approved, aftercare text active); Peeling Ringan (published, its review left pending)
  const svc = (code: string, name: string) => as("own", (db) => publish(db, { kind: "service", code }, {
    name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Hindari sinar matahari langsung 24 jam.",
    eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  const f = await svc("UI-FAC", "Facial Glow");
  if (f.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));
  const peel = await svc("UI-PEEL", "Peeling Ringan");
  // a mock WABA with a Kemang number and the automation templates
  const g = mockWabaGraphPort();
  const { wabaId } = await as("own", (db) => startWabaSignup(db, k(), { onboardingChannel: "cloud_api" }));
  await as("own", (db) => completeWabaSignup(db, wabaId, "code-verified" as never, { port: g }));
  await as("own", (db) => addWaNumber(db, k(), wabaId, { branchId: b1, phoneNumber: "+6281299900001", phoneNumberId: "990000000001" }, { port: g }));
  await as("own", (db) => syncTemplates(db, { port: { ...mockInboxPort(), fetchTemplates: async () => TEMPLATES.map((x) => ({ ...x })) } }));
  let seq = 0;
  const patient = async (name: string, phone: boolean) => {
    const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
         education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-06-15', 'female', 'newborn_via_guardian', 'Fixture sintetis',
         'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [t, name, b1, people.fo.staffId])).rows[0].id as string;
    if (phone) await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, id, `+62856${String(10000000 + ++seq)}`]);
    return id;
  };
  const paused = async <R>(tables: string[], fn: () => Promise<R>) => {
    for (const x of tables) await h.admin.query(`alter table ${x} disable trigger ${x}_guard`);
    try {
      return await fn();
    } finally {
      for (const x of tables) await h.admin.query(`alter table ${x} enable always trigger ${x}_guard`);
    }
  };
  const H = 3_600_000;
  // today in WIB; the scan runs at 09:00 WIB today; visits closed 7 days before at 15:00 WIB
  const today = new Date(Date.now() + 7 * H).toISOString().slice(0, 10);
  const wib = (d: string, hh: number) => new Date(`${d}T${String(hh).padStart(2, "0")}:00:00+07:00`);
  const minus7 = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  const closedVisit = async (pt: string, closed: Date) => {
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, $5) returning id`,
      [t, b1, pt, people.fo.staffId, new Date(closed.getTime() - H)])).rows[0].id as string;
    const exam = await paused(["examinations"], async () => (await h.admin.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id)
        values ($1, $2, $3, $4, $5) returning id`, [t, b1, v, pt, people.doc.staffId])).rows[0].id as string);
    const plan = await paused(["care_plans"], async () => (await h.admin.query(`insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id,
        created_by) values ($1, $2, $3, 'Rencana', 'Kondisi', $4, $5) returning id`, [t, b1, pt, exam, people.doc.staffId])).rows[0].id as string);
    const pi = await paused(["plan_items"], async () => (await h.admin.query(`insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty)
        values ($1, $2, $3, $4, 1, $5, 1) returning id`, [t, b1, plan, exam, f.versionId])).rows[0].id as string);
    await paused(["treatment_executions"], () => h.admin.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id,
        identity_confirmed, state, started_by, started_as, start_command_key, started_at, finished_at, finished_by, finished_as, finish_command_key, outcome)
        values ($1, $2, $3, $4, $5, true, 'finished', $5, 'doctor', $6, $8, $8, $5, 'doctor', $7, 'completed')`,
      [t, b1, v, pi, people.doc.staffId, `k-${k()}`, `k-${k()}`, new Date(closed.getTime() - 30 * 60_000)]));
    await paused(["visits"], () => h.admin.query(`update visits set closed_at = $2, closed_by = $3 where id = $1`, [v, closed, people.fo.staffId]));
  };
  const tpl = (await h.admin.query(`select id from wa_templates where tenant_id = $1 and name = 'pengingat_janji'`, [t])).rows[0].id as string;
  const queuedFor = (pt: string, day: string) => h.admin.query(`select public.outbound_enqueue_do($1, $2, 'care_reminder', $3, $4, $5, 'appointment', gen_random_uuid(), $6::date, null, null, now())`,
    [t, `k-${k()}`, pt, b1, tpl, day]);
  const sari = await patient("Sari Pasien Sintetis", true);
  await queuedFor(sari, today);
  await queuedFor(sari, today);
  await closedVisit(sari, wib(minus7, 15));
  const tono = await patient("Tono Pasien Sintetis", false);
  await closedVisit(tono, wib(minus7, 15));
  await runAutomationScan(appPool, wib(today, 9));
  const log = (await h.admin.query(`select p.full_name, x.scenario, x.state, x.skip_reason, x.cap_deferred_days from automation_occurrences x join patients p on p.id = x.patient_id
     where x.tenant_id = $1 order by p.full_name, x.scenario`, [t])).rows;
  if (!log.some((r) => r.full_name.startsWith("Sari") && r.scenario === "kepuasan" && r.cap_deferred_days === 1)) throw new Error(`seed: Sari not capped ${JSON.stringify(log)}`);
  if (!log.some((r) => r.full_name.startsWith("Tono") && r.skip_reason === "patient_phone_required")) throw new Error(`seed: Tono not skipped ${JSON.stringify(log)}`);
  // Peeling Ringan's first version waits for the facility head's clinical review (the aftercare text is not yet active)
  const peelPending = (await h.admin.query(`select exists (select 1 from catalog_versions where item_id = $1 and state = 'pending_review') p`, [peel.itemId])).rows[0].p as boolean;
  if (!peelPending) throw new Error("seed: Peeling Ringan is not pending review");
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, services: { facial: f.itemId, peel: peel.itemId }, log,
    authUrl, appUrl, db: h.dbName }));
  setKekRingForTests(undefined);
  await pool.end();
  await appPool.end();
});
