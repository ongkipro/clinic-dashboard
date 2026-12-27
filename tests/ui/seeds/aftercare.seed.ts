// HYG-AUDIT-61: in-repo seed for tests/ui/aftercare.spec.ts (pnpm ui:run; not part of pnpm test).
// T-096 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with a WABA, the two aftercare templates, and five
// sent aftercare links — "ready" (two treatments with aftercare, for the OTP flow), "code" (an OTP already sent with a known
// code: the spec enters it; six treatments for the filter), "locked" (5 wrong codes), "expired" (past 7 days), "empty" (the defensive state:
// a listed version that resolves to nothing). Writes $UI_OUT/seed.json. The server shares the KEK (the WABA token is sealed with it).
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { publish } from "../../../src/modules/catalog/catalog";
import { otpHashOf } from "../../../src/modules/crm/aftercare/aftercare";
import { RECORDED_TEMPLATES } from "../../../src/modules/messaging/inbox/fixtures";
import { syncTemplates } from "../../../src/modules/messaging/inbox/inbox";
import { mockInboxPort } from "../../../src/modules/messaging/inbox/mock";
import { runOutboundDispatch } from "../../../src/modules/messaging/outbound/outbound";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { changeSetting } from "../../../src/modules/settings/settings";
import { createHarness, testPool } from "../../rls/harness";
import type { Role } from "../../../src/auth/policy";

it("seeds the T-096 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const kek = Buffer.from(readFileSync(process.env.KEK_FILE!, "utf8").split("\n")[0].split(":")[1], "base64");
  setKekRingForTests({ current: 1, keys: new Map([[1, kek]]) });
  const h = await createHarness();
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const app = await openAppPool({ connectionString: appUrl, max: 3 });
  const owner: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Aftercare Sintetis', 'emkm')`, [t]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Uji 1') returning id`, [t])).rows[0].id as string;
  const person = async (role: Role, branch?: string) => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`${role}.t096ui@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: `Staf ${role}` });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (branch) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: branch });
    return { acc, staffId, role, branch };
  };
  const own = await person("owner"); const fo = await person("fo_cashier", b1); const doc = await person("doctor", b1);
  const as = async <R>(p: typeof own, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: t, actingRole: p.role as never, activeBranchId: p.branch }), fn);
  const k = () => crypto.randomUUID();
  const g = mockWabaGraphPort();
  const { wabaId } = await as(own, (db) => startWabaSignup(db, k(), { onboardingChannel: "cloud_api" }));
  await as(own, (db) => completeWabaSignup(db, wabaId, "code-verified" as never, { port: g }));
  await as(own, (db) => addWaNumber(db, k(), wabaId, { branchId: b1, phoneNumber: "+6281234500001", phoneNumberId: "550000000001" }, { port: g }));
  await as(own, (db) => syncTemplates(db, { port: { ...mockInboxPort(), fetchTemplates: async () => [...RECORDED_TEMPLATES,
    { name: "perawatan_anda", language: "id", category: "utility" as const, status: "approved" as const, body: "Halo {{1}}, panduan perawatan Anda setelah kunjungan di {{2}} tersedia di {{3}}.", paramCount: 3 },
    { name: "kode_otp", language: "id", category: "authentication" as const, status: "approved" as const, body: "{{1}} adalah kode verifikasi Anda.", paramCount: 1 }] } }));
  await as(own, (db) => changeSetting(db, { key: "SET-1", branchId: null, value: { nama: "Klinik Cantik Sintetis", aksen: "#0A6E86" }, reason: "Nama tampil" }));
  const svc = async (code: string, name: string, text: string) => (await as(own, (db) => publish(db, { kind: "service", code }, { name, tax_category: "exempt_medical",
    tax_basis: "Jasa medis", normal_price: 300_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", consent_template: "Templat.",
    delegation: "Dokter", aftercare_text: text, eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"))).versionId;
  const facial = await svc("UI-FG", "Facial Glow", "Hindari sinar matahari langsung selama 3 hari.\nGunakan tabir surya SPF 30 setiap pagi.");
  const peel = await svc("UI-PL", "Chemical Peel", "Gunakan pelembap dua kali sehari. Jangan mengelupas kulit secara paksa.");
  let seq = 0;
  // a closed visit with counted executions → the trigger's notice → the dispatch's token (from the mock port's params)
  const linkFor = async (versions: string[]) => {
    const pt = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
         education, marital_status, registered_branch_id, created_by, created_as) values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text,
         'Rina Pasien', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
      [t, b1, fo.staffId])).rows[0].id as string;
    await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, pt, `+62858000000${++seq}`]);
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b1, pt, fo.staffId])).rows[0].id as string;
    const exam = (await owner.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id) values ($1, $2, $3, $4, $5) returning id`, [t, b1, v, pt, doc.staffId])).rows[0].id as string;
    const plan = (await owner.query(`insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id, created_by) values ($1, $2, $3, 'Rencana', 'Kondisi', $4, $5)
        returning id`, [t, b1, pt, exam, doc.staffId])).rows[0].id as string;
    for (const ver of versions) {
      const pi = (await owner.query(`insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty) values ($1, $2, $3, $4, 1, $5, 1) returning id`,
        [t, b1, plan, exam, ver])).rows[0].id as string;
      const ex = (await owner.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as,
          start_command_key) values ($1, $2, $3, $4, $5, true, $5, 'doctor', $6) returning id`, [t, b1, v, pi, doc.staffId, `k-${k()}`])).rows[0].id as string;
      await owner.query(`update treatment_executions set state = 'finished', finished_at = now(), finished_by = $2, finished_as = 'doctor', finish_command_key = $3, outcome = 'completed'
          where id = $1`, [ex, doc.staffId, `k-${k()}`]);
    }
    await owner.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [v, fo.staffId]);
    let token = "";
    const port = mockInboxPort();
    await runOutboundDispatch(app, { port: { ...port, sendMessage: async (i) => {
      if (i.kind === "template" && i.templateName === "perawatan_anda") token = i.params[2].replace("/aftercare/", "");
      return port.sendMessage(i);
    } } });
    return { token, visit: v };
  };
  // an OTP already sent with a known code (the server's mock port would send a random one the spec cannot read)
  const known = "246810";
  const ready = await linkFor([facial, peel]);
  const more: string[] = [];
  for (const [c, name] of [["UI-T3", "Laser Toning"], ["UI-T4", "Mikrodermabrasi"], ["UI-T5", "Masker Wajah"], ["UI-T6", "Terapi Cahaya"]]) more.push(await svc(c, name, "Bersihkan wajah dengan air biasa malam ini."));
  const code = await linkFor([facial, peel, ...more]); // six: the filter shows above five
  const plain = await svc("UI-KS", "Konsultasi Kulit", "Kontrol ulang bila perlu.");
  // Minta Produk Lagi (0654): the patient of the code link took two cosmetics home a month ago
  const ph = await person("pharmacist", b1);
  const buyer = (await h.admin.query(`select patient_id p from visits where id = $1`, [code.visit])).rows[0].p as string;
  for (const [c, name, price, no] of [["UI-KRM", "Krim Pelembap Malam", 145_000, "NA18200100123"], ["UI-SUN", "Tabir Surya SPF 50 PA++++", 210_000, "NA18200100124"]] as const) {
    const item = (await as(own, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "non_object", tax_basis: "Barang", normal_price: price } as never, "Produk"))).itemId;
    await as(ph, (db) => saveItem(db, k(), null, { catalogItemId: item, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo: no } as never));
    await h.admin.query("set session_replication_role = replica");
    await h.admin.query("alter table dispensings disable trigger dispensings_guard"); // the handover itself is tested in tests/pharmacy
    try {
      await h.admin.query(`insert into dispensings (tenant_id, branch_id, patient_id, invoice_line_id, stock_item_id, quantity, state, prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
        select $1, $2, $3, gen_random_uuid(), si.id, 1, 'handed', now() - interval '30 days', $5, $6, (select id from depots where branch_id = $2 and is_default), now() - interval '30 days', $5, $7, '{}'::jsonb from stock_items si where si.tenant_id = $1 and si.catalog_item_id = $4`,
        [t, b1, buyer, item, ph.staffId, `pk-${k()}`, `hk-${k()}`]);
    } finally {
      await h.admin.query("alter table dispensings enable always trigger dispensings_guard");
      await h.admin.query("set session_replication_role = origin");
    }
  }
  const empty = await linkFor([plain]);
  const locked = await linkFor([facial]);
  const expired = await linkFor([facial]);

  await owner.query(`update aftercare_notices set otp_hash = $2, otp_expires_at = now() + interval '1 hour' where visit_id = $1`, [code.visit, otpHashOf(code.token, known)]); // DEC-117: the stored OTP is HMAC-bound to the link token (HYG-AUDIT-70)
  await owner.query(`update aftercare_notices set otp_attempts = 5, otp_locked_until = now() + interval '1 hour' where visit_id = $1`, [locked.visit]);
  // "empty": the defensive state of a notice whose listed versions carry no text (not reachable through the trigger, which lists only
  // versions with text) — written directly with the guard paused, plus a known code
  await owner.query(`alter table aftercare_notices disable trigger aftercare_notices_guard`);
  try {
    // a version id that resolves to no catalog row (the array has no FK): the page's items are empty
    await owner.query(`update aftercare_notices set catalog_version_ids = array[gen_random_uuid()] where visit_id = $1`, [empty.visit]);
    await owner.query(`update aftercare_notices set otp_hash = $2, otp_expires_at = now() + interval '1 hour' where visit_id = $1`, [empty.visit, otpHashOf(empty.token, known)]);
  } finally {
    await owner.query(`alter table aftercare_notices enable always trigger aftercare_notices_guard`);
  }
  await owner.query(`update aftercare_notices set expires_at = now() - interval '1 minute' where visit_id = $1`, [expired.visit]);
  writeFileSync(`${out}/seed.json`, JSON.stringify({ db: h.dbName, appUrl, links: { ready: ready.token, code: code.token, locked: locked.token, expired: expired.token, empty: empty.token }, knownCode: known }));
  await app.end(); await owner.end();
});
