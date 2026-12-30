// Kasir (UX-12, PR-19, T-072): every route (/kasir, terbuka, jual-cepat, the tagihan, Buat Tagihan for a visit, the
// struk and its PDF) and the actions. Each run seeds in B a counter tagihan (issued, part paid, with a receipt) and an
// open visit; then runs as the caller's own FO/cashier and owner: B's rows are absent from the lists or not found;
// every write on B's rows is refused. As B's staff (positive control) everything succeeds. Synthetic data (MIG-2).
import { linkRequestBill, requestBills, requestSale } from "../../../src/modules/crm/patient-page/links";
import { billPrint } from "../../../src/app/(app)/kasir/bill-print";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { kasirAdditionQueue, releaseAddition } from "../../../src/modules/cashier/additions/additions";
import { chargeConsultationFee } from "../../../src/modules/cashier/consultation/consultation";
import { receiveDeposit, refundDepositForClinic } from "../../../src/modules/cashier/deposits/deposits";
import {
  cancelChargeOnce, findInvoices, getReceipt, issueKasirInvoice, kasirBranchStaff, kasirCounterItems, kasirInvoice, kasirPatientSaleOptions, kasirQueue, kasirSaleAttribution,
  kasirVisitLines, openBills, openKasirInvoice, pollChargeOnce, receivePayment, requestVoid,
} from "../../../src/modules/cashier/kasir/kasir";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../../src/modules/clinical/requests/requests";
import { attributeSale } from "../../../src/modules/commission/commission";
import { syncTemplates } from "../../../src/modules/messaging/inbox/inbox";
import { mockInboxPort } from "../../../src/modules/messaging/inbox/mock";
import { RECORDED_TEMPLATES } from "../../../src/modules/messaging/inbox/fixtures";
import { sendWhatsappBill } from "../../../src/modules/messaging/outbound/outbound";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { changeSetting } from "../../../src/modules/settings/settings";
import { stepUpForTests } from "../../support/step-up";
import { drawerHolds, openShift } from "../../../src/modules/cashier/shifts/shifts";
import { addWaits, closeWait, freeStock, stockWaits } from "../../../src/modules/inventory/free";
import { saveItem } from "../../../src/modules/inventory/stock";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { cancelCharge, createCharge, enableMockPort, pollCharge } from "../../../src/modules/payments/payments";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";
import { png } from "../../support/png";
import { asStaff } from "../as-staff";

process.env.DEPLOY_ENV = "local";
setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 5)]]) });

type CaseRole = "fo_cashier" | "owner" | "pharmacist" | "manager" | "doctor" | "nurse" | "bc" | "facility_head" | "central_cs";
const accOf = new Map<string, string>();
const staffOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  // two_factor_enabled: the doctor signs the examination with the TOTP step-up (HYG-AUDIT-2 seeding of the addition release).
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.ksr72.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Kasir ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner" && role !== "central_cs") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  staffOf.set(k, staffId);
  return acc;
}
const staffIdOf = async (env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole) => {
  await member(env, tenantId, branchId, role);
  return staffOf.get(`${tenantId}:${role}`)!;
};
const as = asStaff(member);
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

let runs = 0;
type Seed = { name: string; invoice: string; number: string; receipt: string; receiptNumber: string; unpaid: string; visit: string; patient: string; item: string; charge: string };
const latest = new Map<string, Seed>();
const items = new Map<string, string>();
async function productOf(env: IsolationEnv, t: string, b: string): Promise<string> {
  let item = items.get(t);
  if (!item) {
    item = (await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code: `KSR-${t.slice(0, 6).toUpperCase()}` },
      { name: "Produk Rahasia Kasir", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 10_000 } as never, "Produk"))).itemId;
    await as(env, t, b, "pharmacist", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: item!, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    items.set(t, item);
  }
  return item;
}
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const k = () => crypto.randomUUID();
  const n = ++runs;
  const item = await productOf(env, t, b);
  const name = `Pasien Rahasia Kasir ${t.slice(0, 8)} ${n}`;
  const id = crypto.randomUUID().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t, b, name, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const { invoiceId: invoice } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { counter: true, patientId: patient }));
  const issued = await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoice, [{ itemId: item, quantity: 2 }]));
  const paid = await as(env, t, b, "fo_cashier", (db) => receivePayment(db, k(), invoice, [{ method: "cash", amount: 5_000, cashTendered: 5_000 }]));
  // an unpaid tagihan of B (a void request is only for unpaid ones)
  const { invoiceId: unpaid } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { counter: true, patientId: patient }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), unpaid, [{ itemId: item, quantity: 1 }]));
  // T-073: a mock port for both tenants and a pending QRIS charge on B's paid-in-part tagihan.
  for (const [tt, bb] of [[t, b], [env.actor.tenantId, env.actor.branchId]]) await as(env, tt, bb, "manager", (db) => enableMockPort(db));
  const { charge_id: charge } = await as(env, t, b, "fo_cashier", (db) => createCharge(db, k(), invoice, { channel: "qris" }));
  const fo = (await env.owner.query(`select s.id from staff s join staff_roles r on r.staff_id = s.id where s.tenant_id = $1 and r.role = 'fo_cashier' limit 1`, [t])).rows[0].id;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, selection) values ($1, $2, $3, 'walk_in', $4, 'done') returning id`,
    [t, b, patient, fo])).rows[0].id as string;
  for (const x of [name, invoice, issued.number, paid.receipt_id, paid.number, unpaid, visit, patient, charge]) env.victimSecret(x);
  const r = { name, invoice, number: issued.number, receipt: paid.receipt_id, receiptNumber: paid.number, unpaid, visit, patient, item, charge };
  latest.set(t, r);
  return r;
}
/** GF-1: B's patient waits for B's product. */
const wait = async (env: IsolationEnv, v: Seed) => {
  await as(env, env.victim.tenantId, env.victim.branchId, "fo_cashier", (db) => addWaits(db, crypto.randomUUID(), v.patient, [{ itemId: v.item, quantity: 1 }]));
  return (await env.owner.query(`select id from stock_waits where tenant_id = $1 and patient_id = $2`, [env.victim.tenantId, v.patient])).rows[0].id as string;
};
/** 0656: a patient and a product of the caller's own clinic. No identity number: an export of that clinic (worker-runner.cases.ts) reads every patient's. */
const ownPatient = async (env: IsolationEnv): Promise<Pick<Seed, "patient" | "item">> => {
  const { tenantId: t, branchId: b } = env.actor;
  const staff = await staffIdOf(env, t, b, "fo_cashier");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Kasir Sendiri', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [t, b, staff])).rows[0].id as string;
  return { patient, item: await productOf(env, t, b) };
};
/** 0656: a request for products of the seed's patient and a counter bill for it, not linked yet. */
const productRequest = async (env: IsolationEnv, v: Pick<Seed, "patient" | "item">) => {
  const request = (await env.owner.query(`insert into patient_page_requests (tenant_id, branch_id, patient_id, kind, items, command_key) values ($1, $2, $3, 'produk', $4, $5) returning id`,
    [env.victim.tenantId, env.victim.branchId, v.patient, JSON.stringify([{ item_id: v.item, code: "ISO", name: "Produk", quantity: 1 }]), crypto.randomUUID()])).rows[0].id as string;
  const bill = await as(env, env.victim.tenantId, env.victim.branchId, "fo_cashier", async (db) => {
    const { invoiceId } = await openKasirInvoice(db, crypto.randomUUID(), { counter: true, patientId: v.patient });
    await issueKasirInvoice(db, crypto.randomUUID(), invoiceId, [{ itemId: v.item, quantity: 1 }]);
    return invoiceId;
  });
  return { request, bill };
};
// ── HYG-AUDIT-2 (R3 cashier): state for the newly wired Kasir writers and the 0148 readers, seeded in B only for the action case ──
// A consultation service with a booking DP (Terima DP, Tagih Konsultasi), a product for the addition plan, a credentialed doctor,
// and B's WhatsApp with the bill template (Kirim Tagihan WhatsApp; mock Graph port, never a live call).
const BILL_TEMPLATES = [...RECORDED_TEMPLATES,
  { name: "tagihan_kunjungan", language: "id", category: "utility" as const, status: "approved" as const,
    body: "Halo {{1}}, tagihan {{2}} sebesar {{3}} dapat dibayar di {{4}}. Balas pesan ini bila ada yang ingin ditanyakan.", paramCount: 4 }];
let waSeq = 0;
// The tenant's live WABA: reuse another case file's (aftercare/pesan keep state on it); connect one only when none is live.
async function waba(env: IsolationEnv, t: string, b: string) {
  const live = (await env.owner.query(`select w.id from waba_accounts w where w.tenant_id = $1 and w.state <> 'revoked'
      and exists (select 1 from waba_routes r where r.tenant_id = w.tenant_id and r.waba_id = w.id and r.active)`, [t])).rows[0];
  if (!live) {
    const g = mockWabaGraphPort();
    const { wabaId } = await as(env, t, b, "owner", (db) => startWabaSignup(db, crypto.randomUUID(), { onboardingChannel: "cloud_api" }));
    const taken = new Set((await env.owner.query(`select meta_waba_id from waba_accounts where state <> 'revoked' and meta_waba_id is not null`)).rows.map((r) => r.meta_waba_id as string));
    const code = (["code-unverified", "code-unverified-2", "code-verified", "code-verified-2"] as const)
      .find((c) => !taken.has({ "code-unverified": "100000000000001", "code-unverified-2": "100000000000005", "code-verified": "100000000000002", "code-verified-2": "100000000000004" }[c]))!;
    await as(env, t, b, "owner", (db) => completeWabaSignup(db, wabaId, code, { port: g }));
    await as(env, t, b, "owner", (db) => addWaNumber(db, crypto.randomUUID(), wabaId, { branchId: b, phoneNumber: `+62816${String(1000000 + ++waSeq)}`,
      phoneNumberId: `5${String(Date.now()).slice(-9)}${waSeq}` }, { port: g }));
  }
  await as(env, t, b, "owner", (db) => syncTemplates(db, { port: { ...mockInboxPort(), fetchTemplates: async () => BILL_TEMPLATES.map((x) => ({ ...x })) } }));
}
type ExtraSetup = { consultVersion: string; productVersion: string };
const extraSetup = new Map<string, ExtraSetup>();
let extraRuns = 0;
// SET-6 (fee) and SET-10 (DP booking) are tenant-wide: on only while this case runs, restored after (later case files close visits
// that carry an examination; a fee in force would block them).
const feeAndDp = (env: IsolationEnv, on: boolean) => as(env, env.victim.tenantId, env.victim.branchId, "owner", async (db) => {
  await changeSetting(db, on ? { key: "SET-6", branchId: null, value: 150_000, reason: "Uji isolasi kasir" } : { key: "SET-6", branchId: null, restore: true, reason: "Kembali ke bawaan" });
  await changeSetting(db, on ? { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji isolasi kasir" }
    : { key: "SET-10", branchId: null, restore: true, reason: "Kembali ke bawaan" });
});
type Extra = { billInvoice: string; addition: string; collector: string; bc: string; billVisit: string; consultVisit: string; appointment: string; deposit: string; charge: string };
async function extras(env: IsolationEnv, v: Seed): Promise<Extra> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const k = () => crypto.randomUUID();
  const doc = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "doctor", fn);
  const fo = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "fo_cashier", fn);
  const docStaff = await staffIdOf(env, t, b, "doctor");
  const collector = await staffIdOf(env, t, b, "fo_cashier");
  const bc = await staffIdOf(env, t, b, "bc");
  let s = extraSetup.get(t);
  if (!s) {
    const own = await staffIdOf(env, t, b, "owner");
    const fh = await staffIdOf(env, t, b, "facility_head");
    for (const [kind, br] of [["str", null], ["sip", b]] as const) {
      const id = (await env.owner.query(
        `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
        [t, docStaff, kind, `KS-${crypto.randomUUID().slice(0, 8)}`, br, br ? "2099-12-31" : null, own])).rows[0].id as string;
      await env.owner.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh]);
    }
    const consult = await as(env, t, b, "owner", (db) => publish(db, { kind: "service", code: `KSC-${t.slice(0, 6).toUpperCase()}` }, {
      name: "Konsultasi Rahasia Kasir", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation",
      prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
      aftercare_text: "Perawatan setelah tindakan", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }],
      booking_dp_enabled: true, booking_dp_amount: 200_000,
    } as never, "Layanan baru"));
    if (consult.approvalId) await as(env, t, b, "facility_head", (db) => (db as unknown as { query: (s: string, a: unknown[]) => Promise<unknown> }).query(`select approval_decide($1, true, null)`, [consult.approvalId]));
    const product = await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code: `KSA-${t.slice(0, 6).toUpperCase()}` },
      { name: "Produk Tambahan Rahasia Kasir", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk uji isolasi"));
    await waba(env, t, b);
    s = { consultVersion: consult.versionId, productVersion: product.versionId };
    extraSetup.set(t, s);
  }
  const n = ++extraRuns;
  // one open visit per patient: each visit gets its own synthetic patient
  const patient = async (label: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await env.owner.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2,
               $6, 'fo_cashier') returning id`,
      [t, b, `Pasien Rahasia Kasir ${label} ${t.slice(0, 8)} ${n}`, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), collector])).rows[0].id as string;
    env.victimSecret(pid);
    return pid;
  };
  const addPatient = await patient("Tambahan");
  const consultPatient = await patient("Konsultasi");
  // Lepas Tindakan Tambahan: a signed examination, a plan, the consent, an approved addition and the consent covering it.
  const addVisit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b, addPatient, collector])).rows[0].id as string;
  const { examId } = await doc((db) => openExam(db, k(), addVisit));
  const { planId } = await doc((db) => createPlan(db, k(), examId, "Program Rahasia Kasir", "Kondisi rahasia"));
  await doc((db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: s!.productVersion, qty: 1 }));
  await doc((db) => signRecord(db, k(), examId, stepUpForTests()));
  const consent = async () => {
    const text = await doc((db) => consentText(db, addVisit, planId));
    await doc((db) => captureConsent(db, k(), { visitId: addVisit, planId, signer: "patient", expectedHash: text.content_hash, signature: png() }));
  };
  await consent();
  const { requestId } = await as(env, t, b, "nurse", (db) => createRequest(db, k(), addVisit, {
    kind: "addition", planId, catalogVersionId: s!.productVersion, stage: 1, qty: 1, reason: "Alasan rahasia kasir" }));
  const addition = ((await doc((db) => decideRequest(db, k(), requestId, true, null))) as { item_id: string }).item_id;
  await consent();
  // Kirim Tagihan WhatsApp: B's open visit with an issued, unpaid tagihan and the patient's phone.
  await env.owner.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, v.patient, `+62857${String(10000000 + n)}`]);
  const { invoiceId: billInvoice } = await fo((db) => openKasirInvoice(db, k(), { patientId: v.patient, visitId: v.visit }));
  await fo((db) => issueKasirInvoice(db, k(), billInvoice, [{ itemId: v.item, quantity: 1 }]));
  // Tagih Konsultasi: a consultation visit (a signed examination, nothing bought).
  const consultVisit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b, consultPatient, collector])).rows[0].id as string;
  const { examId: consultExam } = await doc((db) => openExam(db, k(), consultVisit));
  await doc((db) => signRecord(db, k(), consultExam, stepUpForTests()));
  // Terima DP / Refund DP: two booked appointments of the DP service (the guard paused for the seeding insert); one DP taken now.
  const appt = async (i: number) => {
    const start = new Date(Math.ceil((Date.now() + (48 + n * 4 + i) * 3_600_000) / 900_000) * 900_000);
    await env.owner.query(`alter table appointments disable trigger appointments_guard`);
    try {
      return (await env.owner.query(
        `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
         values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '30 minutes', 'booked', 'phone', $7, 'fo_cashier') returning id`,
        [t, b, v.patient, s!.consultVersion, docStaff, start, collector])).rows[0].id as string;
    } finally {
      await env.owner.query(`alter table appointments enable always trigger appointments_guard`);
    }
  };
  const appointment = await appt(0);
  const refundable = await appt(1);
  const { deposit_id: deposit } = await fo((db) => receiveDeposit(db, k(), refundable, { method: "cash", cashTendered: 200_000 }));
  // Cek Status / Batalkan with the form's key: a pending QRIS charge on a fresh unpaid counter tagihan.
  const { invoiceId: chargeInvoice } = await fo((db) => openKasirInvoice(db, k(), { counter: true, patientId: v.patient }));
  await fo((db) => issueKasirInvoice(db, k(), chargeInvoice, [{ itemId: v.item, quantity: 1 }]));
  const { charge_id: charge } = await fo((db) => createCharge(db, k(), chargeInvoice, { channel: "qris" }));
  for (const x of [addVisit, addition, billInvoice, consultVisit, appointment, deposit, chargeInvoice, charge]) env.victimSecret(x);
  return { billInvoice, addition, collector, bc, billVisit: v.visit, consultVisit, appointment, deposit, charge };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const idMarker = (k: keyof Seed) => (env: IsolationEnv) => String(latest.get(env.victim.tenantId)?.[k] ?? "");
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const route = (id: string, expect: "filtered" | "not-found", m: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker: m, async run(env: IsolationEnv) { const v = await victim(env); return run(env, v) as never; } });

export default defineCases(
  route("/kasir", "filtered", marker, (env) => asMine(env, "fo_cashier", (db) => kasirQueue(db as never, null).then(ok))),
  // Both branches are named: with none the Owner's list opens at the first branch by name, which another case file may have made. B's own branch must be refused to A.
  route("/kasir/terbuka", "filtered", idMarker("number"), async (env) => ok({
    own: await asMine(env, "owner", (db) => openBills(db as never, env.actor.branchId, 1)),
    asked: await asMine(env, "owner", (db) => openBills(db as never, env.victim.branchId, 1)).catch((e) => (e instanceof CommandError ? e.code : Promise.reject(e))),
  })),
  // with it the products' free stock and the patients who wait for goods (GF-1)
  route("/kasir/jual-cepat", "filtered", idMarker("item"), async (env, v) => {
    await wait(env, v);
    const { request } = await productRequest(env, v);
    const sale = await asMine(env, "fo_cashier", (db) => requestSale(db, request));
    if (env.actor.tenantId === env.victim.tenantId ? sale?.patient.id !== v.patient : sale !== null) throw new Error("wrong counter request visibility");
    return asMine(env, "fo_cashier", async (db) => ok({ sale, items: await kasirCounterItems(db as never, null, null), stock: await freeStock(db as never, null, [v.item]), waits: await stockWaits(db as never) }));
  }),
  {
    // Tambah Produk (MW-12): the search behind the bill of a visit reads the products and the free stock of the caller's branch only
    kind: "action",
    id: "app/(app)/kasir/product-add-action",
    marker: idMarker("item"),
    async run(env) {
      const v = await victim(env);
      const items = await asMine(env, "fo_cashier", (db) => kasirCounterItems(db as never, null, null));
      const elsewhere = await outcome(asMine(env, "fo_cashier", (db) => kasirCounterItems(db as never, env.victim.branchId, null)));
      return { attempts: { elsewhere }, body: { items, elsewhere, stock: await asMine(env, "fo_cashier", (db) => freeStock(db as never, null, [v.item])) } };
    },
  },
  route("/kasir/[invoiceId]", "not-found", marker, (env, v) => asMine(env, "owner", (db) => kasirInvoice(db as never, v.invoice).then(ok, notFound))),
  // Cetak Tagihan (N01): the page prints what billPrint reads; an audit row is written only for the caller's own bill.
  route("/kasir/[invoiceId]/cetak", "not-found", marker, (env, v) => asMine(env, "fo_cashier", (db) => billPrint(db as never, v.invoice, "00000000-0000-7000-8000-000000000000").then(ok, notFound))),
  route("/kasir/kunjungan/[visitId]", "not-found", marker, (env, v) => asMine(env, "fo_cashier", (db) => kasirVisitLines(db as never, v.visit).then(ok, notFound))),
  // The built-in receipt body names no patient (BILL-19 commercial facts only): its number is the marker.
  route("/kasir/struk/[receiptId]", "not-found", idMarker("receiptNumber"), (env, v) => asMine(env, "owner", (db) => getReceipt(db as never, v.receipt).then(ok, notFound))),
  // The handler renders the PDF from receipt_get; its data path for B's receipt is refused.
  route("/kasir/struk/[receiptId]/pdf#route", "not-found", idMarker("receiptNumber"), (env, v) => asMine(env, "fo_cashier", (db) => getReceipt(db as never, v.receipt).then(ok, notFound))),
  {
    kind: "action",
    id: "app/(app)/kasir/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      await feeAndDp(env, true);
      try {
      const x = await extras(env, v);
      const waitId = await wait(env, v);
      // 0656: the caller's own request and bill beside B's; `linked` is B's request with its bill, so a read has something to give away
      const own = env.actor.tenantId === env.victim.tenantId;
      const mineEnv: IsolationEnv = { ...env, victim: env.actor };
      const mineSeed = own ? v : await ownPatient(env);
      const [asked, linked, withMine, mine, mineToo] = [await productRequest(env, v), await productRequest(env, v), await productRequest(env, v), await productRequest(mineEnv, mineSeed), await productRequest(mineEnv, mineSeed)];
      await as(env, env.victim.tenantId, env.victim.branchId, "fo_cashier", (db) => linkRequestBill(db, k(), linked.request, linked.bill, null));
      for (const x of [asked, linked, withMine]) for (const id of [x.request, x.bill]) env.victimSecret(id);
      // not found and nothing else: another refusal would mean that the other clinic's row was read first
      const link = async (request: string, bill: string) => {
        const c = await outcome(asMine(env, "fo_cashier", (db) => linkRequestBill(db as never, k(), request, bill, null)));
        if (!own && c !== "ERR_NOT_FOUND") throw new Error(`a request or bill of the other clinic was met: ${c}`);
        return c;
      };
      const billsOf = (role: CaseRole) => asMine(env, role, (db) => requestBills(db as never, [linked.request]));
      const billsFo = await billsOf("fo_cashier"), billsCs = await billsOf("central_cs");
      await outcome(asMine(env, "manager", (db) => openShift(db as never, k(), { openingFloat: 10_000_000 }))); // cash paid back leaves the drawer of who gives it (0556); kept open between runs
      const pollKey = k();
      const cancelKey = k();
      const attempts = {
        // HYG-AUDIT-2 (R3 cashier, 0148): the Kasir readers on B's branch, tagihan and patient
        branchStaff: await outcome(asMine(env, "fo_cashier", (db) => kasirBranchStaff(db as never, env.victim.branchId))),
        saleAttribution: await outcome(asMine(env, "fo_cashier", (db) => kasirSaleAttribution(db as never, v.invoice))),
        additionQueue: await outcome(asMine(env, "fo_cashier", (db) => kasirAdditionQueue(db as never, env.victim.branchId))),
        saleOptions: await outcome(asMine(env, "fo_cashier", (db) => kasirPatientSaleOptions(db as never, env.victim.branchId, v.patient))),
        // E1-07: Cek Status and Batalkan with the form's key on B's pending charge
        pollOnce: await outcome(asMine(env, "fo_cashier", (db) => pollChargeOnce(db as never, pollKey, x.charge))),
        cancelOnce: await outcome(asMine(env, "fo_cashier", (db) => cancelChargeOnce(db as never, cancelKey, x.charge))),
        // 0656: B's request with B's bill, the caller's request with B's bill, B's request with the caller's bill; then what is read of B's linked one.
        // Central CS reads every branch, so only the clinic stands between it and B.
        requestBill: await link(asked.request, asked.bill),
        requestTheirBill: await link(mine.request, withMine.bill),
        requestMyBill: await link(withMine.request, mineToo.bill),
        requestBills: billsFo.length ? "done" : "not_seen",
        requestBillsCs: billsCs.length ? "done" : "not_seen",
        // GF-1: Kabari Saat Ada for B's patient, and B's own wait
        waitAdd: await outcome(asMine(env, "fo_cashier", (db) => addWaits(db as never, k(), v.patient, [{ itemId: v.item, quantity: 1 }]))),
        waitClose: await outcome(asMine(env, "fo_cashier", (db) => closeWait(db as never, k(), waitId, "dropped"))),
        // the newly wired writers on B's addition, tagihan, visits, appointment and deposit
        release: await outcome(asMine(env, "fo_cashier", (db) => releaseAddition(db as never, k(), x.addition, x.collector))),
        attribute: await outcome(asMine(env, "fo_cashier", (db) => attributeSale(db as never, k(), x.billInvoice, { closingBcId: x.bc }))),
        bill: await outcome(asMine(env, "fo_cashier", (db) => sendWhatsappBill(db as never, k(), x.billVisit))),
        consultationCharge: await outcome(asMine(env, "fo_cashier", (db) => chargeConsultationFee(db as never, k(), x.consultVisit))),
        depositReceive: await outcome(asMine(env, "fo_cashier", (db) => receiveDeposit(db as never, k(), x.appointment, { method: "cash", cashTendered: 200_000 }))),
        // HYG-AUDIT-22 (DEC-146): a clinic-caused DP refund is the owner's or a branch manager's, so B's positive control refunds as its manager
        depositRefund: await outcome(asMine(env, "manager", (db) => refundDepositForClinic(db as never, k(), x.deposit, { method: "cash", reason: "Uji isolasi" }))),
        // a tagihan for B's patient or B's visit at the caller's branch
        open: await outcome(asMine(env, "fo_cashier", (db) => openKasirInvoice(db as never, k(), { patientId: v.patient, visitId: v.visit }))),
        counterPatient: await outcome(asMine(env, "fo_cashier", (db) => openKasirInvoice(db as never, k(), { counter: true, patientId: v.patient }))),
        // B's product on the caller's own draft
        issue: await outcome(asMine(env, "fo_cashier", async (db) => {
          const { invoiceId } = await openKasirInvoice(db as never, k(), { counter: true });
          return issueKasirInvoice(db as never, k(), invoiceId, [{ itemId: v.item, quantity: 1 }]);
        })),
        pay: await outcome(asMine(env, "fo_cashier", (db) => receivePayment(db as never, k(), v.invoice, [{ method: "cash", amount: 1, cashTendered: 1 }]))),
        payOwner: await outcome(asMine(env, "owner", (db) => receivePayment(db as never, k(), v.invoice, [{ method: "edc", amount: 1 }]))),
        // HYG-AUDIT-35: the manual QRIS tender on B's tagihan (a fresh reference each run)
        payQris: await outcome(asMine(env, "fo_cashier", (db) => receivePayment(db as never, k(), v.invoice, [{ method: "qris_manual", amount: 1, details: { reference: `ISO-${k()}` } }]))),
        // T-073: the port actions on B's tagihan and B's pending charge (both tenants have the mock port); before the
        // void request, which would leave the unpaid tagihan waiting for a decision.
        portCharge: await outcome(asMine(env, "fo_cashier", (db) => createCharge(db as never, k(), v.unpaid, { channel: "qris" }))),
        portPoll: await outcome(asMine(env, "fo_cashier", (db) => pollCharge(db as never, v.charge).then(() => undefined))),
        portCancel: await outcome(asMine(env, "fo_cashier", (db) => cancelCharge(db as never, v.charge))),
        void: await outcome(asMine(env, "fo_cashier", (db) => requestVoid(db as never, k(), v.unpaid, "Coba lintas"))),
      };
      // a refused poll/cancel never takes the key (the idempotency record is B's only when B ran it)
      const recorded = Number((await env.owner.query(`select count(*)::int n from idempotency_records where key in ($1, $2)`, [pollKey, cancelKey])).rows[0].n);
      if (env.actor.tenantId !== env.victim.tenantId && recorded !== 0) throw new Error("a refused Cek Status/Batalkan recorded the caller's key");
      const read = await asMine(env, "owner", (db) => kasirInvoice(db as never, v.invoice).then((r) => r.patient?.name ?? null, () => null));
      return { attempts, body: { ...attempts, read, recorded, billsFo, billsCs } };
      } finally {
        await feeAndDp(env, false);
      }
    },
  },
  // Cari tagihan (AU-money-2): B's bill by its number, by the patient's name and by the patient; and whether the caller's drawer at B's branch holds money
  { kind: "action", id: "app/(app)/kasir/bill-search-action", marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const ask = (role: CaseRole, by: Parameters<typeof findInvoices>[1]) => asMine(env, role, (db) => findInvoices(db as never, by));
      const found = [await ask("fo_cashier", { query: v.number }), await ask("fo_cashier", { query: v.name }), await ask("owner", { query: v.receiptNumber }), await ask("owner", { patientId: v.patient })];
      const seen = (x: unknown[]) => (x.length ? "done" : "not_seen");
      return { attempts: { number: seen(found[0]), name: seen(found[1]), receipt: seen(found[2]), patient: seen(found[3]),
        drawer: await outcome(asMine(env, "fo_cashier", (db) => drawerHolds(db as never, env.victim.branchId, 1))) }, body: found };
    } },
);
