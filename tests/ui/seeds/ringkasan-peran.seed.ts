// HYG-AUDIT-61: in-repo seed for tests/ui/ringkasan-peran.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 18 (HYG-AUDIT-30) copy of ringkasan-peran.seed.test.ts: adds a finance account ("fin", tenant-wide) so ringkasan-peran.spec.ts can open
// Laporan Stok as Finance and check Unduh per role. One other change:
// W18: GEL-1 and PAD-1 are received as stok_awal (HYG-AUDIT-20 / 0171 now refuses a supplier-less "penerimaan"; the Apotek tile counts goods receipts, seeded below).
// Wave 11 (HYG-AUDIT-48/49) copy of /data/tmp/clinic-dashboard/t107-ui/seed.test.ts: decideRuleVersion now takes an idempotency key first. Signing verifies a real step-up: stepUpForTests().
// T-107 slice 5 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic, one branch (Cabang Kemang). People:
// owner, facility head, marketing, pharmacist, purchasing, auditor, nurse, therapist, doctor (credentialed), FO, manager. Facts for every
// UX-60 home: an open clinical complaint, an open incident, a rejected SATUSEHAT link, a pending record correction and a STR expiring
// in 20 days (Klinis); leads at three stages, a survey (Marketing); a queued dispensing, a near-expiry batch, a quarantined batch, a goods
// receipt today (Apotek); an item below minimum, an open PO, a supplier invoice due in 3 days (Pembelian); a manual discount, a void, a
// write-off (Audit); today's room visit and a booked appointment later today, an own performer commission this month (Ruang).
// Every clinical text carries the sentinel SENTINEL-KLINIS so the spec can prove it never reaches a dashboard. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../../src/modules/cashier/kasir/kasir";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { stepUpForTests } from "../../support/step-up";
import { createRule, decideRuleVersion } from "../../../src/modules/commission/commission";
import { receiveCosted } from "../../../src/modules/inventory/costing/costing";
import { holdBatch, saveItem, setLevel } from "../../../src/modules/inventory/stock";
import { addPrescriptionItem, createPrescription, signPrescription } from "../../../src/modules/pharmacy/pharmacy";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { finishTreatment, startTreatment } from "../../../src/modules/treatment/treatment";
import { createHarness, testPool } from "../../rls/harness";
import { png } from "../../support/png";

const SENT = "SENTINEL-KLINIS";

it("seeds the T-107 UX-60 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 3 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const q = (sql: string, args: unknown[] = []) => h.admin.query(sql, args);
  const t = (await q(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await q(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Ringkasan Sintetis', 'emkm')`, [t]);
  const b1 = (await q(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta') returning id`, [t])).rows[0].id as string;
  const WIDE = ["owner", "marketing", "purchasing", "auditor", "finance"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string; branch?: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fh", "facility_head", "dr. Penanggung Jawab"], ["mk", "marketing", "Mila Marketing"],
    ["ph", "pharmacist", "Sari Apoteker"], ["pu", "purchasing", "Putra Pembelian"], ["au", "auditor", "Ani Auditor"], ["nur", "nurse", "Ners Dita"],
    ["thr", "therapist", "Tari Terapis"], ["doc", "doctor", "dr. Maya"], ["fo", "fo_cashier", "Lina Front Office"], ["mgr", "manager", "Maya Manajer"], ["fin", "finance", "Fani Keuangan"]] as const) {
    const email = `${key}.t107@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role, branch: WIDE.includes(role) ? undefined : b1 };
  }
  // the seeding doctor signs (record_sign needs an enrolled factor); the browser run never signs in as the doctor
  await q(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  for (const [kind, b] of [["str", null], ["sip", b1]] as const) {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t, people.doc.staffId, kind, `UI-${kind}`, b, b ? "2099-12-31" : null, people.own.staffId])).rows[0].id as string;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, people.fh.staffId]);
  }
  // the nurse: a verified STR (no expiry) and a SIPP expiring in 20 days (Klinis: STR/SIP hampir habis); both are needed to start a treatment
  for (const [kind, br, exp] of [["str", null, null], ["sipp", b1, 20]] as const) {
    const cid = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'perawat', $5, '2024-01-01', current_date + $6::int, $7) returning id`,
      [t, people.nur.staffId, kind, `UI-${kind}-NUR`, br, exp, people.own.staffId])).rows[0].id as string;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [cid, people.fh.staffId]);
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: people[key].branch }), fn);
  const k = () => crypto.randomUUID();
  const off = async <R>(tables: string[], fn: () => Promise<R>) => {
    const tg: [string, string][] = [];
    for (const tb of tables) for (const r of (await q(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`, [tb])).rows) tg.push([tb, r.tgname]);
    for (const [tb, g] of tg) await q(`alter table ${tb} disable trigger ${g}`);
    try { return await fn(); } finally { for (const [tb, g] of tg) await q(`alter table ${tb} enable always trigger ${g}`); }
  };
  const room = (await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan 1', 'treatment') returning id`, [t, b1])).rows[0].id as string;
  const svc = await as("own", (db) => publish(db, { kind: "service", code: "UI-FAC" }, {
    name: "Facial Ringkasan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }],
  } as never, "Layanan baru"));
  if (svc.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [svc.approvalId]));
  const serum = (await as("own", (db) => publish(db, { kind: "product", code: "UI-SRM" }, { name: "Serum Ringkasan", tax_category: "non_object", tax_basis: "Barang", normal_price: 300_000 } as never, "Produk"))).itemId as string;
  const rule = await as("own", (db) => createRule(db, k(), { contributionType: "performer", name: "Pelaksana", kind: "fixed", fixedAmount: 75_000 }));
  await as("own", (db) => decideRuleVersion(db, k(), rule.versionId, "activate"));
  // adults with a (synthetic, opaque) identity ciphertext: a newborn_via_guardian identity would require a guardian to sign the consent
  const patient = async (name: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await q(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
        marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-06-15', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier')
      returning id`, [t, name, b1, people.own.staffId, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  };
  // Ruang: a visit today in Ruang Tindakan 1, treated by the nurse (her own commission 75,000 this month), then a second visit waiting
  // (minutes ago the appointment started; each visit gets its own room slot so the reservations never overlap)
  const visitWith = async (name: string, minutesAgo: number) => {
    const pid = await patient(name);
    const apt = await off(["appointments"], async () => (await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at,
        state, channel, created_by, created_as, state_changed_at, state_changed_by) values ($1, $2, $3, $4, $5, now() - make_interval(mins => $7), now() - make_interval(mins => $7 - 30), 'arrived',
        'phone', $6, 'fo_cashier', now() - make_interval(mins => $7), $6) returning id`, [t, b1, pid, svc.versionId, people.nur.staffId, people.fo.staffId, minutesAgo])).rows[0].id as string);
    await q(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at, active)
       select $1, $2, $3, 'room', $4, starts_at, ends_at, true from appointments where id = $3`, [t, b1, apt, room]);
    const v = (await q(`insert into visits (tenant_id, branch_id, patient_id, appointment_id, kind, checked_in_by) values ($1, $2, $3, $4, 'booked', $5) returning id`,
      [t, b1, pid, apt, people.fo.staffId])).rows[0].id as string;
    const { examId } = await as("doc", (db) => openExam(db, k(), v));
    const { planId } = await as("doc", (db) => createPlan(db, k(), examId, "Program Ringkasan", `Kondisi ${SENT}`));
    const { itemId } = await as("doc", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: svc.versionId, qty: 1 }));
    await as("doc", (db) => signRecord(db, k(), examId, stepUpForTests()));
    const ct = await as("doc", (db) => consentText(db, v, planId));
    await as("doc", (db) => captureConsent(db, k(), { visitId: v, planId, signer: "patient", expectedHash: ct.content_hash, signature: png() }));
    return { pid, v, item: itemId as string, examId };
  };
  const a = await visitWith("Siti Rahma", 90);
  const { invoiceId: ia } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: a.pid, visitId: a.v }));
  await as("fo", (db) => issueKasirInvoice(db, k(), ia, [{ itemId: svc.itemId, quantity: 1 }]));
  await as("fo", (db) => receivePayment(db, k(), ia, [{ method: "cash", amount: 250_000, cashTendered: 250_000 }, // four methods: a list of three or fewer has no sort links
    { method: "qris_manual", amount: 150_000, details: { reference: "412345678902" } }, { method: "transfer", amount: 60_000, details: { bank: "BCA", reference: "TRF-RINGKASAN" } },
    { method: "edc", amount: 40_000, details: { card_type: "debit", bank: "BCA", trace: "123456", approval_code: "A1B2C3" } }]));
  const e = await as("nur", (db) => startTreatment(db, k(), a.v, { planItemId: a.item, performerId: people.nur.staffId, identityConfirmed: true }));
  await as("nur", (db) => finishTreatment(db, k(), e.executionId, { outcome: "completed" }));
  const b = await visitWith("Dewi Lestari", 45);
  // the next arriving patient: booked later TODAY (WIB) for the nurse — halfway between now and the WIB midnight, so a late-evening run
  // never lands on tomorrow (T-107 close 2: "now + 20 min" at 23:44 WIB was tomorrow and the reader rightly showed nobody)
  const pn = await patient("Ani Wijaya");
  await off(["appointments"], async () => q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel,
      created_by, created_as)
      select $1, $2, $3, $4, $5, x.s, x.s + interval '1 minute', 'booked', 'phone', $6, 'fo_cashier'
        from (select now() + ((((now() at time zone 'Asia/Jakarta')::date + 1)::timestamp at time zone 'Asia/Jakarta') - now()) / 2 as s) x`,
    [t, b1, pn, svc.versionId, people.nur.staffId, people.fo.staffId]));
  // Klinis: an open clinical complaint, an open incident, a rejected SATUSEHAT link, a pending record correction (all with the sentinel)
  await off(["complaint_tasks"], async () => q(`insert into complaint_tasks (tenant_id, branch_id, patient_id, visit_id, kind, source, triage, summary, due_at, flagged_by, flagged_as)
     values ($1, $2, $3, $4, 'klinis', 'visit_note', 'kuning', $5, now() + interval '1 day', $6, 'nurse')`, [t, b1, b.pid, b.v, `Kemerahan ${SENT}`, people.nur.staffId]));
  await off(["clinical_incidents"], async () => q(`insert into clinical_incidents (tenant_id, branch_id, classification, occurred_at, patient_id, visit_id, summary, immediate_response,
       reported_by, reported_as, command_key) values ($1, $2, 'knc', now() - interval '2 hours', $3, $4, $5, 'Ditangani segera', $6, 'nurse', $7)`,
    [t, b1, b.pid, b.v, `Hampir salah ${SENT}`, people.nur.staffId, `inc-${k()}`]));
  await off(["satusehat_links"], async () => q(`insert into satusehat_links (tenant_id, branch_id, environment, visit_id, fhir_type, local_key, organization_id, current_revision, status, status_reason)
     values ($1, $2, 'sandbox', $3, 'Encounter', 'ui:enc', '10000123', 1, 'failed', 'invalid')`, [t, b1, a.v]).catch(() => undefined));
  await off(["approvals", "record_corrections"], async () => {
    const ap = (await q(`insert into approvals (tenant_id, branch_id, type, subject_kind, subject_id, request_reason, requested_by, requested_as)
       values ($1, $2, 'record_late_correction', 'record_correction', gen_random_uuid(), 'Koreksi uji', $3, 'doctor') returning id`, [t, b1, people.doc.staffId])).rows[0].id;
    await q(`insert into record_corrections (id, tenant_id, branch_id, examination_id, delta, reason, approval_id, requested_by, requested_as)
       values (gen_random_uuid(), $1, $2, $3, $4::jsonb, 'Koreksi diagnosis uji', $5, $6, 'doctor')`, [t, b1, a.examId, JSON.stringify({ assessment: SENT }), ap, people.doc.staffId]);
  });
  // Marketing: leads at three stages and a survey
  await off(["leads"], async () => {
    for (const [stage, resp] of [["new", false], ["contacted", true], ["contacted", true]] as const) {
      await q(`insert into leads (tenant_id, branch_id, source, stage, first_response_at, contacted_at, created_by, created_as, command_key)
         values ($1, $2, 'instagram', $3, $4, $4, $5, 'central_cs', $6)`, [t, b1, stage, resp ? new Date() : null, people.mk.staffId, `ld-${k()}`]);
    }
  });
  // r4 (re-review 3dcdb005 #3): a populated K14 with mixed effective SLAs — the branch is open around the clock, SET-20 is the default 15
  // until 2 hours ago and 30 since; two `ads` leads answered in 20 minutes, one entered under SLA 15 (late), one under SLA 30 (on time).
  // The three leads above (answered at once / new) entered under SLA 30. Expected: leads 5, within 15 min 2, SLA 15: 0 of 1, SLA 30: 3 of 4.
  await off(["branch_hours", "setting_versions", "leads"], async () => {
    for (const wd of [0, 1, 2, 3, 4, 5, 6]) await q(`insert into branch_hours (tenant_id, branch_id, weekday, opens, closes) values ($1, $2, $3, '00:00', '23:59:59')`, [t, b1, wd]);
    const ago = (h: number, m = 0) => new Date(Date.now() - h * 3_600_000 + m * 60_000);
    await q(`insert into setting_versions (tenant_id, key, value, effective_from, state, changed_by, changed_as, changed_name, reason)
       values ($1, 'SET-20', '30'::jsonb, $2, 'active', $3, 'owner', 'Ibu Pemilik', 'SLA uji')`, [t, ago(2), people.own.staffId]);
    for (const h0 of [3, 1]) await q(`insert into leads (tenant_id, branch_id, source, stage, first_response_at, contacted_at, created_by, created_as, command_key, created_at)
       values ($1, $2, 'ads', 'contacted', $3, $3, $4, 'central_cs', $5, $6)`, [t, b1, ago(h0, 20), people.mk.staffId, `ld-${k()}`, ago(h0)]);
  });
  await off(["surveys"], async () => q(`insert into surveys (tenant_id, branch_id, visit_id, patient_id, score, review_eligible, command_key, recorded_by, recorded_as)
     values ($1, $2, $3, $4, 3, false, $5, $6, 'manager')`, [t, b1, a.v, a.pid, `sv-${k()}`, people.mgr.staffId])); // score 3: no follow-up required
  // Apotek / Pembelian: stock facts
  const mat = async (code: string, name: string) => {
    const cat = (await as("own", (db) => publish(db, { kind: "material", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return (await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId as string;
  };
  const gel = await mat("UI-GEL", "Gel Ringkasan"); const pad = await mat("UI-PAD", "Kasa Ringkasan");
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  await as("ph", (db) => receiveCosted(db, k(), null, { itemId: gel, batchNo: "GEL-1", expiry: day(12), quantity: "3", reason: "stok_awal", unitCost: 10_000 }));
  const held = (await as("ph", (db) => receiveCosted(db, k(), null, { itemId: pad, batchNo: "PAD-1", expiry: day(300), quantity: "10", reason: "stok_awal", unitCost: 2_000 }))).batchId;
  await as("ph", (db) => holdBatch(db, k(), held, "quarantined", "Karantina uji"));
  await as("ph", (db) => setLevel(db, k(), null, gel, "5", "10"));
  const sup = (await q(`insert into suppliers (tenant_id, name, created_by, updated_by) values ($1, 'PT Pemasok Sintetis', $2, $2) returning id`, [t, people.pu.staffId])).rows[0].id as string;
  await off(["purchase_orders"], async () => q(`insert into purchase_orders (tenant_id, branch_id, supplier_id, number, state, command_key, created_by, sent_at)
     values ($1, $2, $3, 'PO-261119-0001', 'sent', $4, $5, now())`, [t, b1, sup, `po-${k()}`, people.pu.staffId]));
  await off(["supplier_invoices"], async () => q(`insert into supplier_invoices (tenant_id, branch_id, supplier_id, kind, number, invoice_date, due_date, total, command_key, recorded_by, recorded_as)
     values ($1, $2, $3, 'purchase', 'FP-001', $4, $5, 1250000, $6, $7, 'purchasing')`, [t, b1, sup, day(-27), day(3), `si-${k()}`, people.pu.staffId]));
  const g1 = (await q(`select id from depots where branch_id = $1 and is_default`, [b1])).rows[0].id as string;
  await off(["goods_receipts"], async () => q(`insert into goods_receipts (id, tenant_id, branch_id, supplier_id, depot_id, command_key, received_by, received_as)
     values (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 'pharmacist')`, [t, b1, sup, g1, `gr-${k()}`, people.ph.staffId]));
  // a queued dispensing (to prepare): the doctor's signed prescription on the waiting visit
  await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const serumV = (await q(`select id from catalog_versions where item_id = $1 and state = 'active'`, [serum])).rows[0].id as string;
  const { prescriptionId } = await as("doc", (db) => createPrescription(db, k(), b.v));
  await as("doc", (db) => addPrescriptionItem(db, k(), prescriptionId, { catalogVersionId: serumV, quantity: "1", externalUse: false, signa: "2x sehari" }));
  await as("doc", (db) => signPrescription(db, k(), prescriptionId, stepUpForTests()));
  // Audit: a manual discount within the cashier's limit, a voided invoice, a write-off
  const pd = await patient("Pasien Diskon");
  const { invoiceId: idisc } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: pd }));
  await as("fo", (db) => issueKasirInvoice(db, k(), idisc, [{ itemId: serum, quantity: 1, discount: 15_000, why: { reason: "setia" } }]));
  // over the cashier's limit (SET-12 fo 0 %): the manager approves it within the manager limit (10 %), then the line carries 15,000
  const dap = (await q(`select l.discount_approval_id a from invoice_lines l where l.invoice_id = $1`, [idisc])).rows[0].a as string | null;
  if (dap) await as("mgr", (db) => decideApproval(db, dap, true));
  const pv = await patient("Pasien Void");
  const { invoiceId: ivoid } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: pv }));
  await as("fo", (db) => issueKasirInvoice(db, k(), ivoid, [{ itemId: serum, quantity: 1 }]));
  const { approvalId } = await as("fo", (db) => requestVoid(db, k(), ivoid, "Salah item"));
  await as("mgr", (db) => decideApproval(db, approvalId, true));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branch: b1, sentinel: SENT,
    patients: { treated: "Siti Rahma", waiting: "Dewi Lestari", next: "Ani Wijaya" }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
