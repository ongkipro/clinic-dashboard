// HYG-AUDIT-61: in-repo seed for tests/ui/komisi.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 7 copy of /data/tmp/clinic-dashboard/t087-ui/seed.test.ts with the current keyed commission signatures.
// T-087 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with one branch; owner, finance, manager, two BCs
// (Ayu closing, Rani guiding), a registrar FO, a doctor (performer), an auditor, an admin pusat; the fixture rule set (closing 5 %, guiding
// 2 %, new patient 1 %, performer Rp50.000) plus a draft version for the owner to put in force; two paid visits of Rp2.000.000 (scenario
// 10). Two months ago: a paid batch; last month: a batch submitted by finance and waiting for the owner. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { stepUpForTests } from "../../support/step-up";
import { createRule, decideRuleVersion, getBatch, markBatchPaid, newRuleVersion, openBatch, sendBatch } from "../../../src/modules/commission/commission";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { confirmSelection } from "../../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../../src/modules/treatment/treatment";
import { closeVisit } from "../../../src/modules/visits/visits";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-087 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Komisi Sintetis', 'emkm')`, [t]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t])).rows[0].id as string;
  const WIDE = ["owner", "auditor", "admin_pusat", "finance"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fin", "finance", "Lina Keuangan"], ["mgr", "manager", "Budi Manajer"],
    ["bc", "bc", "Ayu BC"], ["bc2", "bc", "Rani BC"], ["fo", "fo_cashier", "Rina Kasir"], ["doc", "doctor", "dr. Sekar"], ["fh", "facility_head", "dr. Hadi"],
    ["au", "auditor", "Tari Auditor"], ["ap", "admin_pusat", "Sinta Admin Pusat"]] as const) {
    const email = `${key}.t087@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: WIDE.includes(people[key].role) ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  // signing a record needs the doctor's second factor (T-053); the browser run never signs in as the doctor
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.doc.acc]);
  // the doctor's credentials (the treatment gate)
  for (const [kind, b] of [["str", null], ["sip", b1]] as const) {
    const id = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [t, people.doc.staffId, kind, `NO-${kind}`, b, b ? "2099-12-31" : null, people.own.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, people.fh.staffId]);
  }
  const f = await as("own", (db) => publish(db, { kind: "service", code: "KM-FAC" }, {
    name: "Facial Brightening", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 2_000_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan Facial Brightening.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (f.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));
  const rules: Record<string, string> = {};
  for (const [type, name, v] of [["closing_bc", "Closing BC standar", { kind: "percent", basisPoints: 500 }], ["guiding_bc", "BC pendamping standar", { kind: "percent", basisPoints: 200 }],
    ["new_patient", "Pendaftar pasien baru", { kind: "percent", basisPoints: 100 }], ["performer", "Pelaksana tindakan", { kind: "fixed", fixedAmount: 50_000 }]] as const) {
    const r = await as("fin", (db) => createRule(db, k(), { contributionType: type, name, ...v } as never));
    await as("own", (db) => decideRuleVersion(db, k(), r.versionId, "activate"));
    rules[type] = r.ruleId;
  }
  // a draft waiting for the owner: closing 6 % from next month
  const nextMonth = (await h.admin.query(`select to_char(date_trunc('month', now() at time zone 'Asia/Jakarta') + interval '1 month', 'YYYY-MM-DD') d`)).rows[0].d as string;
  await as("fin", (db) => newRuleVersion(db, k(), rules.closing_bc, { kind: "percent", basisPoints: 600, effectiveFrom: `${nextMonth}T00:00:00+07:00` }));
  // two visits (new patients registered by Rina), paid by transfer and treated
  const png = () => { const b = Buffer.alloc(80); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(640, 16); b.writeUInt32BE(240, 20); return b; };
  const lines: string[] = [];
  for (const name of ["Pasien Sintetis Satu", "Pasien Sintetis Dua"]) {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
        marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $6, 'fo_cashier') returning id`,
      [t, b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name, people.fo.staffId])).rows[0].id as string;
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b1, pid, people.fo.staffId])).rows[0].id as string;
    const { examId } = await as("doc", (db) => openExam(db, k(), v));
    const { planId } = await as("doc", (db) => createPlan(db, k(), examId, "Program Facial", "Kondisi sintetis"));
    const { itemId } = await as("doc", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: f.versionId, qty: 1 }));
    await as("doc", (db) => signRecord(db, k(), examId, stepUpForTests()));
    const ct = await as("doc", (db) => consentText(db, v, planId));
    await as("doc", (db) => captureConsent(db, k(), { visitId: v, planId, signer: "patient", expectedHash: ct.content_hash, signature: png() }));
    await as("fo", (db) => confirmSelection(db, k(), v, { items: [{ planItemId: itemId }], closingBcId: people.bc.staffId, guidingBcId: people.bc2.staffId }));
    const { invoiceId } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: pid, visitId: v }));
    await as("fo", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: f.itemId, quantity: 1 }]));
    await as("fo", (db) => receivePayment(db, k(), invoiceId, [{ method: "transfer", amount: 2_000_000, details: { bank: "BCA", reference: `TRF-${name.length}` } }]));
    const { executionId } = await as("doc", (db) => startTreatment(db, k(), v, { planItemId: itemId, performerId: people.doc.staffId, identityConfirmed: true }));
    await as("doc", (db) => finishTreatment(db, k(), executionId, { outcome: "completed" }));
    await as("fo", (db) => closeVisit(db, k(), v));
    lines.push((await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string);
  }
  // the first visit's commission two months ago (paid batch), the second's last month (waiting batch)
  const back = async (line: string, monthsAgo: number) => {
    await h.admin.query(`alter table commission_entitlements disable trigger commission_entitlements_insert_only`);
    try {
      await h.admin.query(`update commission_entitlements set accrued_at = (date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => $2) + interval '10 days') at time zone 'Asia/Jakarta'
        where contribution_id in (select id from commission_contributions where invoice_line_id = $1)`, [line, monthsAgo]);
    } finally {
      await h.admin.query(`alter table commission_entitlements enable always trigger commission_entitlements_insert_only`);
    }
  };
  await back(lines[0], 2);
  await back(lines[1], 1);
  const period = async (m: number) => (await h.admin.query(`select to_char(date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => $1), 'YYYY-MM') k`, [m])).rows[0].k as string;
  // the submit of the page: the amounts that were read and the suggested pay date (0278)
  const submit = async (batchId: string) => {
    const d = await as("fin", (db) => getBatch(db, batchId));
    return as("fin", (db) => sendBatch(db, k(), batchId, { payOn: d.window!.suggested, seen: d.seen! }));
  };
  // three months ago: dr. Sekar alone, approved and not paid; the browser run pays it once the accountant's answer is approved (tax per person)
  const three = (await h.admin.query(`insert into commission_contributions (tenant_id, branch_id, staff_id, contribution_type, source_kind, source_id, rule_version_id, sale_at)
    select $1, $2, $3, 'performer', 'treatment_execution', gen_random_uuid(), v.id, now() - interval '3 months' from commission_rule_versions v where v.tenant_id = $1 and v.rule_id = $4 and v.state = 'active' returning id`,
    [t, b1, people.doc.staffId, rules.performer])).rows[0].id as string;
  await h.admin.query(`insert into commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id, accrued_at)
    values ($1, $2, $3, $4, 1200000, 0, 'execution', gen_random_uuid(), (date_trunc('month', now() at time zone 'Asia/Jakarta') - interval '3 months' + interval '10 days') at time zone 'Asia/Jakarta')`, [t, b1, three, people.doc.staffId]);
  const p3 = await period(3);
  const taxed = (await as("fin", (db) => openBatch(db, k(), p3))).batchId;
  const ap3 = await submit(taxed);
  await as("own", (db) => decideApproval(db, ap3, true));
  const p2 = await period(2);
  const paid = (await as("fin", (db) => openBatch(db, k(), p2))).batchId;
  const ap2 = await submit(paid);
  await as("own", (db) => decideApproval(db, ap2, true));
  await as("fin", (db) => markBatchPaid(db, k(), paid, "transfer"));
  const p1 = await period(1);
  const waiting = (await as("fin", (db) => openBatch(db, k(), p1))).batchId;
  const ap1 = await submit(waiting);
  // 0269: Rani still has to give back Rp600.000 of the paid batch, after the second one was submitted (it does not take from it)
  await h.admin.query(`alter table payout_batch_branches disable trigger user`);
  try {
    await h.admin.query(`update payout_batch_branches set debt_new = 600000 where batch_id = $1 and staff_id = $2`, [paid, people.bc2.staffId]);
  } finally {
    for (const { n } of (await h.admin.query(`select tgname n from pg_trigger where tgrelid = 'payout_batch_branches'::regclass and not tgisinternal`)).rows)
      await h.admin.query(`alter table payout_batch_branches enable always trigger "${n}"`);
  }
  const debt = (await h.admin.query(`insert into staff_commission_receivables (tenant_id, staff_id, source_batch_line_id, amount)
    select tenant_id, staff_id, id, 600000 from payout_batch_lines where batch_id = $1 and staff_id = $2 returning id`, [paid, people.bc2.staffId])).rows[0].id as string;
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1 }, batches: { paid, waiting, taxed }, approvals: { waiting: ap1 }, debt,
    periods: { paid: p2, waiting: p1 }, authUrl, appUrl, db: h.dbName }));
  setKekRingForTests(undefined);
  await pool.end();
  await appPool.end();
});
