// 0331 (DECIDED-q-vendor.md V1–V5): the billing values entered by one vendor person and approved by another; bank transfers confirmed by a second
// person; VAT rounded half up; late bills dated today; the daily job; PPh 23 withheld by the clinic with its slip; the vendor carries the channel
// cost; the tax invoice number. Each writer refused for every other role, another clinic and a double submit. Synthetic data; nothing is sent.
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { CommandError } from "../../../src/lib/command";
import { bayar, cancelWithholding, chooseWithholding, dailyTenant, runAdvice, runBillingDaily, sendSlip, tenantView } from "../../../src/modules/vendor/billing/billing";
import { billingDetail, billingList, billingSettings, cancelDecision, decideDecision, decideSlip, decideTransfer, type DecisionInput, issueBilling, recordTaxInvoice, recordTransfer,
  requestDecision, slipFile } from "../../../src/modules/vendor/billing/console";
import { adviceSettled, createSurcharged, SETTLED_STATUS } from "../../../src/modules/vendor/billing/fixtures";
import { mockAutolarisPort } from "../../../src/modules/vendor/billing/mock";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { bootstrapVendor, createVendorStaff, decideVendorRequest, requestVendorAction, type VendorCaller, vendorDualIdentityClinicDecide } from "../../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testPool } from "../../rls/harness";
import { issue } from "./issue";

let h: Harness; let app: pg.Pool; let exec: pg.Pool; let vendor: pg.Pool; let owner: pg.Pool; let unbound: pg.Pool;
let n = 0;
const IP = "203.0.113.10";
const WIB = (d: string) => new Date(`${d}T09:00:00+07:00`);
const TODAY = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const plus = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const PDF = Buffer.from("%PDF-1.4 bukti potong sintetis");
const PAYER = { id: "T1", name: "PT Klinik Sintetis", phone: "081200000000", email: "owner@klinik-sintetis.test" };
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
type P = { acc: string; token: string };
let PO: P; let PO2: P; let FIN: P; let FIN2: P; let AUD: P; let SUP: P;
const c = (p: P) => ({ token: p.token, ip: IP });

async function account(tag: string) {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`${tag}${++n}@sintetis.test`])).rows[0].id as string;
}
async function person(tag: string): Promise<P> {
  const acc = await account(tag);
  const token = `tok${++n}${"y".repeat(30)}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now())`, [acc, token]);
  return { acc, token };
}
type Clinic = { tenantId: string; ownerAcc: string; finAcc: string; apAcc: string };
async function clinic(goLive: string): Promise<Clinic> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Keputusan Sintetis', 'emkm')`, [tenantId]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang 1', 'Asia/Jakarta')`, [tenantId]);
  await h.admin.query(`alter table tenant_lifecycle_events disable trigger user`);
  await h.admin.query(`insert into tenant_lifecycle_events (tenant_id, from_state, to_state, reason, actor_kind, actor, at)
    values ($1, 'onboarding', 'live', 'Fixture uji keputusan tagihan', 'service', 'billing.fixture', $2)`, [tenantId, WIB(goLive)]);
  await h.admin.query(`alter table tenant_lifecycle_events enable trigger user`);
  const member = async (role: "owner" | "finance" | "admin_pusat") => {
    const acc = await account(role);
    const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf ${role}` });
    await assignRole(h.admin, { tenantId, staffId, role });
    return acc;
  };
  return { tenantId, ownerAcc: await member("owner"), finAcc: await member("finance"), apAcc: await member("admin_pusat") };
}
const as = async <T>(cl: Clinic, who: "ownerAcc" | "finAcc" | "apAcc", role: string, fn: (db: pg.PoolClient) => Promise<T>) =>
  withTenantContext(app, await resolveContext(app, cl[who], { tenantId: cl.tenantId, actingRole: role }), fn as never) as Promise<T>;
const view = (cl: Clinic) => as(cl, "ownerAcc", "owner", (db) => tenantView(db));
const billView = async (cl: Clinic, inv: string) => (await view(cl)).invoices.find((i) => i.id === inv)!;
const invoices = async (t: string) => (await h.admin.query(`select *, to_char(issue_date, 'YYYY-MM-DD') issued, to_char(due_date, 'YYYY-MM-DD') due from vendor_invoices where tenant_id = $1 order by period`, [t])).rows;
const reminded = async (t: string) => (await h.admin.query(`select r.kind from vendor_reminders r where r.tenant_id = $1 order by r.sent_at`, [t])).rows.map((r) => r.kind as string);
const credits = async (t: string) => (await h.admin.query(`select kind, amount_rupiah a, remaining_rupiah r from vendor_credit_notes where tenant_id = $1 order by created_at`, [t])).rows;

const TAX = { responsible: "Penanggung Jawab Pajak Uji", responsibleOn: TODAY };
const ask = (d: Partial<DecisionInput> & { kind: string; payload: object }): DecisionInput =>
  ({ evidence: "SURAT-UJI-01", responsible: null, responsibleOn: null, effectiveFrom: null, reason: "Uji keputusan penagihan", ...d });
async function decided(d: DecisionInput) {
  const r = await requestDecision(vendor, c(FIN), d);
  if (!r.ok) throw new Error(`${r.code} ${r.reason}`);
  const x = await decideDecision(vendor, c(PO), r.data.id, true, "");
  if (!x.ok) throw new Error(`${x.code} ${x.reason}`);
  return r.data.id;
}
const NON_PKP = () => ask({ kind: "tax_status", payload: { is_pkp: false, from: null }, evidence: "SURAT-NON-PKP-UJI", ...TAX });
const TREATMENT = () => ask({ kind: "tax_treatment", payload: {}, evidence: "PMK 131/2024 Pasal 3; PER-11/PJ/2025 Pasal 129", ...TAX });
async function taxStatus(sql: string) {
  await h.admin.query(`update vendor_profile set ${sql} where id = 1`);
}
const transfer = (inv: string, amount: number, o: Partial<{ key: string; receivedOn: string; reference: string }> = {}) =>
  ({ invoiceId: inv, key: o.key ?? crypto.randomUUID(), receivedOn: o.receivedOn ?? TODAY, amount, sender: "PT Klinik Keputusan Sintetis", reference: o.reference ?? `TRF/${++n}/UJI` });
async function paidBy(inv: string, amount: number, receivedOn = TODAY) {
  const r = await recordTransfer(vendor, c(FIN), transfer(inv, amount, { receivedOn }));
  if (!r.ok) throw new Error(`${r.code} ${r.reason}`);
  const x = await decideTransfer(vendor, c(PO), r.data.id, true, "");
  if (!x.ok) throw new Error(`${x.code} ${x.reason}`);
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  unbound = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  exec = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 3 });
  vendor = testPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 3 });
  [PO, PO2, FIN, FIN2, AUD, SUP] = [await person("po"), await person("po"), await person("fin"), await person("fin"), await person("aud"), await person("sup")];
  const op = await owner.connect();
  try {
    const caller: VendorCaller = { accountId: PO.acc, ip: IP, mfaAt: new Date() };
    await bootstrapVendor(op, PO.acc, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    await createVendorStaff(op, caller, PO2.acc, "Pemilik Platform Kedua", ["platform_owner", "vendor_finance"]);
    await createVendorStaff(op, caller, FIN.acc, "Keuangan Vendor", ["vendor_finance"]);
    await createVendorStaff(op, caller, FIN2.acc, "Keuangan Vendor Kedua", ["vendor_finance"]);
    await createVendorStaff(op, caller, AUD.acc, "Auditor Vendor", ["vendor_auditor"]);
    await createVendorStaff(op, caller, SUP.acc, "Dukungan Vendor", ["support"]);
  } finally {
    op.release();
  }
});
afterAll(async () => {
  await Promise.all([app, unbound, exec, vendor, owner].map((p) => p?.end()));
  await h?.close();
});

describe("V2–V5: a billing value needs two vendor people", () => {
  it("nothing is recorded at the start; vendor finance asks, the asker cannot approve, a platform owner approves and the value is in force", async () => {
    const s0 = await billingSettings(vendor, c(AUD));
    expect(s0.ok && s0.data.current).toEqual({ tax_status: null, tax_treatment: null, income_tax_bp: null, bank_account: null, fee_bearer: null, settlement_rules: [] });
    const r = await requestDecision(vendor, c(FIN), NON_PKP());
    if (!r.ok) throw new Error(r.code);
    expect(await requestDecision(vendor, c(FIN2), NON_PKP())).toMatchObject({ ok: false, code: "ERR_IDEMPOTENCY_CONFLICT", reason: "already_pending" }); // double submit
    expect(await decideDecision(vendor, c(FIN), r.data.id, true, "")).toMatchObject({ ok: false, code: "ERR_FORBIDDEN", reason: "role_not_held" });
    expect((await billingSettings(vendor, c(PO))).ok).toBe(true);
    expect(await decideDecision(vendor, c(PO), r.data.id, true, "")).toMatchObject({ ok: true, data: { state: "approved" } });
    expect(await decideDecision(vendor, c(PO), r.data.id, true, "")).toMatchObject({ ok: false, reason: "already_decided" });
    // a platform owner who asks needs another platform owner
    const own = await requestDecision(vendor, c(PO2), TREATMENT());
    if (!own.ok) throw new Error(own.code);
    expect(await decideDecision(vendor, c(PO2), own.data.id, true, "")).toMatchObject({ ok: false, code: "ERR_APPROVER_IS_REQUESTER" });
    expect(await decideDecision(vendor, c(PO), own.data.id, false, "")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" }); // a refusal needs its reason
    expect((await decideDecision(vendor, c(PO), own.data.id, true, "")).ok).toBe(true);
    const s = await billingSettings(vendor, c(FIN));
    expect(s.ok && s.data.current).toMatchObject({ tax_status: { is_pkp: false, from: null }, tax_treatment: "PMK 131/2024 Pasal 3; PER-11/PJ/2025 Pasal 129" });
    expect((await h.admin.query(`select field from vendor_profile_changes where field in ('is_pkp','tax_evidence_ref')`)).rows).toEqual([{ field: "tax_evidence_ref" }]);
    // the database itself refuses one person on both sides
    expect(await code(h.admin.query(`insert into vendor_billing_decisions (kind, payload, evidence_ref, effective_from, reason, requested_by, requested_as, state, decided_by, decided_at)
      select 'bank_account', '{}', 'xxx', now(), 'xxx', id, 'platform_owner', 'pending', id, now() from vendor_staff limit 1`))).toBe("raw:23514");
  });
  it("other vendor roles and a stranger are refused; wrong values are refused; the asker can take the request back", async () => {
    const d = ask({ kind: "bank_account", payload: { bank: "Bank Uji", number: "1234567890", holder: "PT Vendor Uji" } });
    for (const p of [AUD, SUP]) expect(await requestDecision(vendor, c(p), d)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect(await billingSettings(vendor, c(SUP))).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect(await requestDecision(vendor, { token: "bukan-token-yang-sah-sama-sekali-00", ip: IP }, d)).toMatchObject({ ok: false, reason: "no_session" });
    for (const bad of [{ ...d, payload: { bank: "Bank Uji", number: "12-34", holder: "PT Vendor Uji" } }, { ...d, kind: "price" }, { ...NON_PKP(), responsible: null }, { ...NON_PKP(), payload: { is_pkp: true, from: null } },
      { ...NON_PKP(), payload: { is_pkp: "mungkin" } }, { ...NON_PKP(), responsibleOn: plus(TODAY, 1) }, ask({ kind: "fee_bearer", payload: { bearer: "tenant" } }),
      ask({ kind: "income_tax", payload: { rate_bp: 50, valid_until: null }, ...TAX }), ask({ kind: "income_tax", payload: { rate_bp: 1500, valid_until: null }, ...TAX })]) {
      expect(await requestDecision(vendor, c(FIN), bad), JSON.stringify(bad)).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    }
    const r = await requestDecision(vendor, c(FIN), d);
    if (!r.ok) throw new Error(r.code);
    expect(await cancelDecision(vendor, c(FIN2), r.data.id)).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
    expect((await cancelDecision(vendor, c(FIN), r.data.id)).ok).toBe(true);
    expect(await decideDecision(vendor, c(PO), r.data.id, true, "")).toMatchObject({ ok: false, reason: "already_decided" });
    // no clinic login and no direct table access
    expect(await code(app.query(`select vendor_console_billing_settings('x', 'y')`))).toBe("raw:42501");
    for (const t of ["vendor_billing_decisions", "vendor_bank_transfers", "vendor_withholdings", "vendor_withholding_slips", "vendor_tax_invoices"]) {
      expect(await code(vendor.query(`select 1 from ${t}`)), t).toBe("raw:42501");
      expect(await code(app.query(`select 1 from ${t}`)), t).toBe("raw:42501");
    }
  });
  it("QRIS/VA opens only after a settled status is confirmed; it can be closed again by two people", async () => {
    const r = await requestDecision(vendor, c(FIN), ask({ kind: "fee_bearer", payload: { bearer: "vendor" }, evidence: "SURAT-AUTOLARIS-UJI" }));
    if (!r.ok) throw new Error(r.code);
    expect(await decideDecision(vendor, c(PO), r.data.id, true, "")).toMatchObject({ ok: false, reason: "settlement_rule_first" });
    await decided(ask({ kind: "settlement_rule", payload: { meaning: "settled", status: SETTLED_STATUS }, evidence: "SURAT-AUTOLARIS-UJI" }));
    // a wrong meaning is corrected by two people, and a status can be taken out of use
    const meanings = async () => (await h.admin.query(`select meaning from autolaris_settlement_rules where status = $1 and confirmed`, [SETTLED_STATUS])).rows.map((x) => x.meaning);
    await decided(ask({ kind: "settlement_rule", payload: { meaning: "failed", status: SETTLED_STATUS } }));
    expect(await meanings()).toEqual(["failed"]);
    await decided(ask({ kind: "settlement_rule", payload: { meaning: "none", status: SETTLED_STATUS } }));
    expect(await meanings()).toEqual([]);
    await decided(ask({ kind: "settlement_rule", payload: { meaning: "settled", status: SETTLED_STATUS }, evidence: "SURAT-AUTOLARIS-UJI" }));
    expect((await decideDecision(vendor, c(PO), r.data.id, true, "")).ok).toBe(true);
    // never the last settled status while clinics can pay through the provider
    for (const meaning of ["failed", "none"]) {
      const last = await requestDecision(vendor, c(FIN), ask({ kind: "settlement_rule", payload: { meaning, status: SETTLED_STATUS } }));
      expect(last.ok && await decideDecision(vendor, c(PO), last.data.id, true, "")).toMatchObject({ ok: false, reason: "close_payments_first" });
      expect(last.ok && (await cancelDecision(vendor, c(FIN), last.data.id)).ok).toBe(true);
    }
    expect(await meanings()).toEqual(["settled"]);
    expect((await h.admin.query(`select channel_fee_bearer b, fee_bearer_ref e from vendor_billing_policy`)).rows[0]).toEqual({ b: "vendor", e: "SURAT-AUTOLARIS-UJI" });
    await decided(ask({ kind: "fee_bearer", payload: { bearer: "none" } }));
    expect((await h.admin.query(`select channel_fee_bearer b, fee_bearer_ref e from vendor_billing_policy`)).rows[0]).toEqual({ b: null, e: null });
    await decided(ask({ kind: "fee_bearer", payload: { bearer: "vendor" }, evidence: "SURAT-AUTOLARIS-UJI" }));
  });
});

describe("dates of a decision", () => {
  it("a word that PostgreSQL reads as a date and a letter that ends before it starts are refused", async () => {
    const bad = (d: Partial<DecisionInput> & { kind: string; payload: object }) => requestDecision(vendor, c(FIN), ask({ evidence: "SURAT-UJI-TANGGAL", ...TAX, ...d }));
    for (const d of [
      { kind: "income_tax", payload: { rate_bp: 0, valid_until: "infinity" }, effectiveFrom: TODAY },
      { kind: "income_tax", payload: { rate_bp: 0, valid_until: "tomorrow" }, effectiveFrom: TODAY },
      { kind: "income_tax", payload: { rate_bp: 50, valid_until: plus(TODAY, -1) }, effectiveFrom: TODAY },
      { kind: "tax_status", payload: { is_pkp: true, from: "infinity" } },
      { kind: "tax_status", payload: { is_pkp: true, from: "tomorrow" } },
    ]) expect(await bad(d), JSON.stringify(d)).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
  });
});

describe("V4: VAT", () => {
  const vat = async (amount: number, on = TODAY) => (await h.admin.query(`select vat, basis ->> 'status' s from vendor_billing_vat($1, $2)`, [amount, on])).rows[0];
  it("half a rupiah and more goes up in both steps (PER-11/PJ/2025 Pasal 129)", async () => {
    await taxStatus(`is_pkp = true, pkp_effective_from = '2026-01-01', tax_evidence_ref = 'SKPKP-UJI'`);
    for (const [amount, expected] of [[1_000_000, 110_000], [500_000, 55_000], [333_333, 36_667], [750_000, 82_500]]) expect(await vat(amount), String(amount)).toEqual({ vat: expected, s: "pkp" });
    // a bill before the PKP start date is a bill of a company that is not PKP, not a bill held for ever
    expect(await vat(1_000_000, "2025-12-31")).toEqual({ vat: 0, s: "non_pkp" });
    await taxStatus(`is_pkp = false, pkp_effective_from = null, tax_evidence_ref = null`);
    expect(await vat(1_000_000)).toEqual({ vat: null, s: null });
    await taxStatus(`tax_evidence_ref = 'SURAT-NON-PKP-UJI'`);
  });
  it("the tax invoice number and date: only on a bill with VAT, only vendor finance, never on two bills; a correction keeps the first row", async () => {
    await taxStatus(`is_pkp = true, pkp_effective_from = '2026-01-01', tax_evidence_ref = 'SKPKP-UJI'`);
    const [a, b] = [await clinic(TODAY), await clinic(TODAY)];
    await issue(owner);
    await taxStatus(`is_pkp = false, pkp_effective_from = null, tax_evidence_ref = 'SURAT-NON-PKP-UJI'`);
    const plain = await clinic(TODAY);
    await issue(owner);
    const [ia, ib, ip] = [(await invoices(a.tenantId))[0].id, (await invoices(b.tenantId))[0].id, (await invoices(plain.tenantId))[0].id];
    expect(await recordTaxInvoice(vendor, c(PO), ia, "04002500000000001", TODAY)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect(await recordTaxInvoice(vendor, c(FIN), ip, "04002500000000001", TODAY)).toMatchObject({ ok: false, reason: "bill_without_vat" });
    expect(await recordTaxInvoice(vendor, c(FIN), ia, "123", TODAY)).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect((await recordTaxInvoice(vendor, c(FIN), ia, "0400.2500.0000.00001", TODAY)).ok).toBe(true);
    expect((await recordTaxInvoice(vendor, c(FIN), ia, "04002500000000001", TODAY)).ok).toBe(true); // the same again: no second row
    expect(await recordTaxInvoice(vendor, c(FIN), ib, "04002500000000001", TODAY)).toMatchObject({ ok: false, reason: "number_used" });
    expect((await recordTaxInvoice(vendor, c(FIN), ia, "04002500000000002", TODAY)).ok).toBe(true);
    expect((await h.admin.query(`select count(*)::int c from vendor_tax_invoices where invoice_id = $1`, [ia])).rows[0].c).toBe(2);
    // the first number was typed on the wrong bill: corrected there, it is free for the right one, and the new one is taken
    expect(await recordTaxInvoice(vendor, c(FIN), ib, "04002500000000002", TODAY)).toMatchObject({ ok: false, reason: "number_used" });
    expect((await recordTaxInvoice(vendor, c(FIN), ib, "04002500000000001", TODAY)).ok).toBe(true);
    const v = (await view(a)).invoices[0];
    expect([v.tax_invoice, v.vat_status]).toEqual([{ number: "04002500000000002", date: TODAY }, "pkp"]);
    expect((await view(plain)).invoices[0]).toMatchObject({ tax_invoice: null, vat_status: "non_pkp", vat: 0 });
  });
});

describe("V1: bills", () => {
  it("the tax status entered three months late: every missing bill carries today's date and is due in 10 days, with no reminder", async () => {
    await taxStatus(`tax_evidence_ref = null`);
    const start = `${plus(`${TODAY.slice(0, 7)}-01`, -80).slice(0, 7)}-15`; // the 15th, three months back
    const cl = await clinic(start);
    expect(await issueBilling(vendor, c(FIN), cl.tenantId)).toMatchObject({ ok: true, data: { issued: 0, held: 4 } });
    const wait = await billingList(vendor, c(FIN));
    expect(wait.ok && wait.data.tenants.find((t) => t.id === cl.tenantId)?.first_bill).toEqual({ since: start, bills: 4, fee: 1_000_000, fee_default: true, held: true });
    await taxStatus(`tax_evidence_ref = 'SURAT-NON-PKP-UJI'`);
    const lastDue = plus(TODAY, TODAY.endsWith("-01") ? 9 : 10); // on the 1st the bill of this month is not late: due on the 10th
    // seen before the button: the fee (the default: no fee was recorded), the days and the VAT
    const d = await billingDetail(vendor, c(FIN), cl.tenantId);
    if (!d.ok) throw new Error(d.code);
    expect(d.data.plan.map((p) => [p.kind, p.fee_default, p.vat, p.issue_date, p.due_date])).toEqual([["first", true, 0, TODAY, plus(TODAY, 10)], ...Array(2).fill(["monthly", true, 0, TODAY, plus(TODAY, 10)]), ["monthly", true, 0, TODAY, lastDue]]);
    expect(d.data.plan[0]).toMatchObject({ service_from: start, days: d.data.plan[0].days_in_month - 14 });
    expect(await invoices(cl.tenantId)).toEqual([]);
    expect(await issueBilling(vendor, c(FIN), cl.tenantId)).toMatchObject({ ok: true, data: { issued: 4, held: 0 } });
    const inv = await invoices(cl.tenantId);
    expect(inv.map((i) => [i.issued, i.due, i.fee_source])).toEqual([...Array(3).fill([TODAY, plus(TODAY, 10), "default"]), [TODAY, lastDue, "default"]]);
    expect(inv.map((i) => i.amount_rupiah)).toEqual(d.data.plan.map((p) => p.amount));
    await runBillingDaily(exec);
    expect(await reminded(cl.tenantId)).toEqual([]);
    // three weeks later one reminder per bill, the latest stage, however often the job runs
    expect(await dailyTenant(exec, cl.tenantId, WIB(plus(TODAY, 25)))).toMatchObject({ reminded: 4 });
    expect(await dailyTenant(exec, cl.tenantId, WIB(plus(TODAY, 25)))).toMatchObject({ reminded: 0 });
    expect(new Set(await reminded(cl.tenantId))).toEqual(new Set(["plus14"]));
  });
  it("the daily job never makes a clinic's first bill; with a first bill it makes the later months once, also with two workers", async () => {
    const [fresh, cl] = [await clinic("2026-10-05"), await clinic("2026-10-05")];
    await issueBilling(vendor, c(FIN), cl.tenantId);
    const before = (await invoices(cl.tenantId)).length;
    const next = `${plus(`${TODAY.slice(0, 7)}-28`, 5).slice(0, 7)}-01`;
    const both = await Promise.all([dailyTenant(exec, cl.tenantId, WIB(next)), dailyTenant(exec, cl.tenantId, WIB(next))]);
    expect(both.map((x) => x.issued).sort()).toEqual([0, 1]);
    const inv = await invoices(cl.tenantId);
    expect(inv).toHaveLength(before + 1);
    expect(inv.at(-1)).toMatchObject({ issued: next, due: plus(next, 9), kind: "monthly" });
    expect(await dailyTenant(exec, fresh.tenantId, WIB(next))).toEqual({ issued: 0, held: 0, reminded: 0 });
    expect(await invoices(fresh.tenantId)).toEqual([]);
    expect(await code(app.query(`select vendor_billing_daily($1, now(), 'billing.daily')`, [cl.tenantId]))).toBe("raw:42501");
  });
});

describe("V2: a bank transfer is confirmed by another person", () => {
  let cl: Clinic; let inv: string; let total: number;
  beforeEach(async () => {
    cl = await clinic(TODAY);
    await issue(owner);
    const i = (await invoices(cl.tenantId))[0];
    [inv, total] = [i.id, i.total_rupiah];
  });
  it("recorded changes nothing; the recorder cannot confirm; the platform owner confirms once and the bill is paid with the real way of payment", async () => {
    const t = transfer(inv, total, { reference: "FT 2612-0001/A" });
    for (const p of [PO, AUD, SUP]) expect(await recordTransfer(vendor, c(p), t)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    const r = await recordTransfer(vendor, c(PO2), t); // holds both roles
    if (!r.ok) throw new Error(r.code);
    expect(await recordTransfer(vendor, c(PO2), t)).toMatchObject({ ok: true, data: { id: r.data.id, replayed: true } }); // double submit
    expect(await recordTransfer(vendor, c(PO2), { ...t, receivedOn: plus(TODAY, -1) })).toMatchObject({ ok: false, reason: "key_reused" });
    expect(await recordTransfer(vendor, c(FIN), { ...t, key: crypto.randomUUID(), reference: "ft26120001a" })).toMatchObject({ ok: false, reason: "reference_used" });
    expect((await invoices(cl.tenantId))[0].state).toBe("issued");
    expect((await view(cl)).invoices[0].transfers).toEqual([{ received_on: TODAY, amount: total }]);
    expect(await decideTransfer(vendor, c(PO2), r.data.id, true, "")).toMatchObject({ ok: false, code: "ERR_APPROVER_IS_REQUESTER" });
    expect(await decideTransfer(vendor, c(FIN), r.data.id, true, "")).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    const twice = await Promise.all([decideTransfer(vendor, c(PO), r.data.id, true, ""), decideTransfer(vendor, c(PO), r.data.id, true, "")]);
    expect(twice.map((x) => x.ok).sort()).toEqual([false, true]);
    expect((await invoices(cl.tenantId))[0].state).toBe("paid");
    const v = (await view(cl)).invoices[0];
    expect([v.outstanding, v.transfers, v.payments]).toEqual([0, [], [expect.objectContaining({ amount: total, method: "transfer", reff_id: "FT 2612-0001/A", channel: null })]]);
    expect((await h.admin.query(`select count(*)::int c from vendor_payments where invoice_id = $1`, [inv])).rows[0].c).toBe(1);
    // names and references stay out of the log
    expect(JSON.stringify((await h.admin.query(`select * from vendor_actions where tenant_id = $1`, [cl.tenantId])).rows)).not.toMatch(/FT 2612|Keputusan Sintetis/);
  });
  it("less leaves the rest open; a refused line frees its reference; more becomes a credit for the other open bill", async () => {
    await paidBy(inv, 1000);
    expect((await view(cl)).invoices[0]).toMatchObject({ state: "issued", outstanding: total - 1000, payable: total - 1000 });
    const bad = await recordTransfer(vendor, c(FIN), transfer(inv, 5000, { reference: "SALAH-KETIK-1" }));
    if (!bad.ok) throw new Error(bad.code);
    expect(await decideTransfer(vendor, c(PO), bad.data.id, false, "")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect((await decideTransfer(vendor, c(PO), bad.data.id, false, "Nominal salah ketik")).ok).toBe(true);
    expect((await recordTransfer(vendor, c(FIN), transfer(inv, 6000, { reference: "SALAH-KETIK-1" }))).ok).toBe(true);
    const next = `${plus(`${TODAY.slice(0, 7)}-28`, 5).slice(0, 7)}-01`;
    await dailyTenant(exec, cl.tenantId, WIB(next));
    const two = await invoices(cl.tenantId);
    await paidBy(inv, total - 1000 + two[1].total_rupiah + 7);
    expect((await invoices(cl.tenantId)).map((i) => i.state)).toEqual(["paid", "credited"]);
    expect(await credits(cl.tenantId)).toEqual([{ kind: "overpayment", a: two[1].total_rupiah + 7, r: 7 }]);
  });
  it("bad input and a bill that does not exist are refused", async () => {
    for (const t of [transfer(inv, 0), transfer(inv, 10, { receivedOn: plus(TODAY, 1) }), transfer(inv, 10, { reference: "--1-" }), transfer(inv, 10, { key: "x" })]) {
      expect(await recordTransfer(vendor, c(FIN), t)).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    }
    expect(await recordTransfer(vendor, c(FIN), transfer(crypto.randomUUID(), 10))).toMatchObject({ ok: false, code: "ERR_NOT_FOUND" });
  });
  it("a transfer while a VA is open pays the bill once and hides the VA; the VA's payment becomes a credit", async () => {
    const port = mockAutolarisPort();
    const ctx = await resolveContext(app, cl.ownerAcc, { tenantId: cl.tenantId, actingRole: "owner" });
    const t0 = new Date();
    expect((await bayar(app, unbound, ctx, port, { key: crypto.randomUUID(), invoiceId: inv, channel: "VABNI", payer: PAYER, now: t0 })).state).toBe("pending");
    expect((await view(cl)).invoices[0].attempts[0].instruction).toMatchObject({ virtual_account: expect.any(String) });
    await paidBy(inv, total);
    expect((await view(cl)).invoices[0]).toMatchObject({ state: "paid", attempts: [{ state: "pending", instruction: null }] });
    port.next("advice", adviceSettled(total));
    expect(await runAdvice(exec, port, { now: new Date(t0.getTime() + 120_000) })).toMatchObject({ settled: 1 });
    expect(await credits(cl.tenantId)).toEqual([{ kind: "overpayment", a: total, r: total }]);
  });
  it("V5: a provider total above the bill is refused: no instruction, a review item, and the clinic can try again", async () => {
    const port = mockAutolarisPort();
    const ctx = await resolveContext(app, cl.ownerAcc, { tenantId: cl.tenantId, actingRole: "owner" });
    port.next("create", createSurcharged(`9${++n}77`, total));
    expect((await bayar(app, unbound, ctx, port, { key: crypto.randomUUID(), invoiceId: inv, channel: "VABNI", payer: PAYER })).state).toBe("failed");
    expect((await h.admin.query(`select state, closed_by, provider_total, instruction from vendor_payment_attempts where invoice_id = $1`, [inv])).rows)
      .toEqual([{ state: "failed", closed_by: "total_mismatch", provider_total: total + 3000, instruction: null }]);
    expect((await h.admin.query(`select kind from vendor_billing_reviews where tenant_id = $1`, [cl.tenantId])).rows).toEqual([{ kind: "total_mismatch" }]);
    expect((await bayar(app, unbound, ctx, port, { key: crypto.randomUUID(), invoiceId: inv, channel: "VABNI", payer: PAYER })).state).toBe("pending");
    const d = await billingDetail(vendor, c(AUD), cl.tenantId);
    expect(d.ok && d.data.invoices[0].attempts.map((a) => a.channel_cost)).toEqual([3000, 3000]);
  });
  it("a double click on Bayar makes one attempt and both clicks get it", async () => {
    const ctx = await resolveContext(app, cl.ownerAcc, { tenantId: cl.tenantId, actingRole: "owner" });
    const o = { key: crypto.randomUUID(), invoiceId: inv, channel: "VABNI", payer: PAYER };
    const both = await Promise.all([bayar(app, unbound, ctx, mockAutolarisPort(), o), bayar(app, unbound, ctx, mockAutolarisPort(), o)]);
    expect(both.map((x) => x.replayed).sort()).toEqual([false, true]);
    expect(both[0].attemptId).toBe(both[1].attemptId);
  });
  it("the clinic sees the vendor's account only after two people approved it", async () => {
    expect((await view(cl)).bank_account).toBeNull();
    const r = await requestDecision(vendor, c(FIN), ask({ kind: "bank_account", payload: { bank: "Bank Uji", number: "1234567890", holder: "PT Vendor Uji" } }));
    if (!r.ok) throw new Error(r.code);
    expect((await view(cl)).bank_account).toBeNull();
    await decideDecision(vendor, c(PO), r.data.id, true, "");
    expect((await view(cl)).bank_account).toEqual({ bank: "Bank Uji", number: "1234567890", holder: "PT Vendor Uji" });
  });
});

describe("V3: the clinic withholds PPh 23", () => {
  const shownOn = async (cl: Clinic, inv: string) => (await billView(cl, inv)).withholding!.id;
  const choose = (cl: Clinic, inv: string, key = crypto.randomUUID() as string, who: "ownerAcc" | "finAcc" | "apAcc" = "finAcc", role = "finance") => as(cl, who, role, (db) => chooseWithholding(db, key, inv));
  const slip = (cl: Clinic, inv: string, amount: number, o: Partial<{ key: string; number: string; date: string; content: Buffer }> = {}) =>
    as(cl, "finAcc", "finance", (db) => sendSlip(db, { key: o.key ?? crypto.randomUUID(), invoiceId: inv, number: o.number ?? `BP-${++n}-UJI`, date: o.date ?? TODAY, amount, fileName: "bukti.pdf", content: o.content ?? PDF }));
  const takeBack = async (cl: Clinic, inv: string) => {
    const shown = await shownOn(cl, inv);
    return as(cl, "finAcc", "finance", (db) => cancelWithholding(db, inv, shown));
  };
  async function bill() {
    const cl = await clinic(TODAY);
    await issue(owner);
    const i = (await invoices(cl.tenantId))[0];
    return { cl, inv: i.id as string, total: i.total_rupiah as number, amount: i.amount_rupiah as number, held: Math.round(i.amount_rupiah * 0.02) };
  }
  it("refused until the vendor recorded its income tax status; then 2% of the full fee, once; other roles and other clinics refused", async () => {
    const { cl, inv, total, held } = await bill();
    expect((await view(cl)).withholding_rate_bp).toBeNull();
    expect(await code(choose(cl, inv))).toBe("ERR_VERSION_CONFLICT:income_tax_pending");
    await decided(ask({ kind: "income_tax", payload: { rate_bp: 200, valid_until: null }, evidence: "PMK 141/PMK.03/2015 Pasal 1", effectiveFrom: "2026-01-01", ...TAX }));
    expect((await view(cl)).withholding_rate_bp).toBe(200);
    expect(await code(choose(cl, inv, undefined, "apAcc", "admin_pusat"))).toBe("ERR_FORBIDDEN:");
    const other = await clinic(TODAY);
    expect(await code(choose(other, inv))).toBe("ERR_NOT_FOUND:");
    const key = crypto.randomUUID();
    expect(await choose(cl, inv, key)).toMatchObject({ amount: held, replayed: false });
    expect(await choose(cl, inv, key)).toMatchObject({ amount: held, replayed: true });
    expect(await code(choose(cl, inv))).toBe("ERR_VERSION_CONFLICT:withholding_active");
    expect((await billView(cl, inv))).toMatchObject({ outstanding: total, payable: total - held, withholding: { rate_bp: 200, amount: held, held, expected_by: null, lapsed: false, slip: null } });
    // a VA made after the choice asks the lower amount
    const ctx = await resolveContext(app, cl.ownerAcc, { tenantId: cl.tenantId, actingRole: "owner" });
    await bayar(app, unbound, ctx, mockAutolarisPort(), { key: crypto.randomUUID(), invoiceId: inv, channel: "VABNI", payer: PAYER });
    expect((await h.admin.query(`select amount_rupiah a from vendor_payment_attempts where invoice_id = $1`, [inv])).rows).toEqual([{ a: total - held }]);
    expect(await code(takeBack(cl, inv))).toBe("ERR_VERSION_CONFLICT:attempt_open");
  });
  it("paid short with a slip: no reminder while it is awaited, checked by vendor finance, then Lunas; the slip cannot be changed after sending", async () => {
    const { cl, inv, total, held } = await bill();
    await choose(cl, inv);
    await paidBy(inv, total - held);
    const month = new Date(`${TODAY.slice(0, 7)}-01T00:00:00Z`);
    const day = (m: number, d: number) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + m, d)).toISOString().slice(0, 10);
    expect((await billView(cl, inv))).toMatchObject({ state: "issued", outstanding: held, payable: 0, withholding: { held, expected_by: day(1, 20), ends_on: day(2, 0) } });
    expect(await dailyTenant(exec, cl.tenantId, WIB(day(1, 20)))).toMatchObject({ reminded: 0 });
    expect(await code(slip(cl, inv, held + 1))).toBe("ERR_INVALID_INPUT:slip_amount");
    expect(await code(slip(cl, inv, held, { date: plus(TODAY, 1) }))).toBe("ERR_INVALID_INPUT:slip_date");
    expect(await code(slip(cl, inv, held, { content: Buffer.from("<html>bukan berkas</html>") }))).toMatch(/^ERR_INVALID_FILE/);
    const key = crypto.randomUUID();
    const s = await slip(cl, inv, held, { key, number: "BP-0001/XII" });
    expect(await slip(cl, inv, held, { key, number: "BP-0001/XII" })).toEqual({ id: s.id, replayed: true });
    expect(await code(slip(cl, inv, held))).toBe("ERR_VERSION_CONFLICT:slip_sent");
    expect(await code(takeBack(cl, inv))).toBe("ERR_VERSION_CONFLICT:slip_sent");
    // the vendor's own delay never makes the clinic late
    expect((await h.admin.query(`select held, lapsed from vendor_withholding_now($1, $2)`, [inv, day(4, 1)])).rows[0]).toEqual({ held, lapsed: false });
    const f = await slipFile(vendor, c(AUD), s.id);
    expect(f.ok && Buffer.from(f.data.content, "base64").equals(PDF)).toBe(true);
    expect(await slipFile(vendor, c(SUP), s.id)).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    expect(await decideSlip(vendor, c(PO), s.id, true, "")).toMatchObject({ ok: false, code: "ERR_FORBIDDEN" });
    const both = await Promise.all([decideSlip(vendor, c(FIN), s.id, true, ""), decideSlip(vendor, c(FIN2), s.id, true, "")]);
    expect(both.map((x) => x.ok).sort()).toEqual([false, true]);
    expect((await billView(cl, inv))).toMatchObject({ state: "paid", outstanding: 0, withholding: { slip: { number: "BP-0001/XII", state: "accepted" } } });
    expect(await credits(cl.tenantId)).toEqual([{ kind: "withholding", a: held, r: 0 }]);
  });
  it("one of our team who also works in the clinic does not accept the slip he sent himself; a colleague does", async () => {
    const { cl, inv, held } = await bill();
    const both = await person("both");
    const op = await owner.connect();
    const caller = (acc: string): VendorCaller => ({ accountId: acc, ip: IP, mfaAt: new Date() });
    try {
      await createVendorStaff(op, caller(PO.acc), both.acc, "Keuangan Ganda", ["vendor_finance"]);
      const req = await requestVendorAction(op, caller(SUP.acc), cl.tenantId, { kind: "dual_identity", accountId: both.acc }, "Petugas vendor membantu klinik");
      expect(await decideVendorRequest(op, caller(PO.acc), req, true)).toBe("approved");
      await as(cl, "ownerAcc", "owner", (db) => vendorDualIdentityClinicDecide(db, req, true));
    } finally {
      op.release();
    }
    const { staffId } = await createMembership(owner, { tenantId: cl.tenantId, accountId: both.acc, displayName: "Keuangan Ganda" });
    await assignRole(h.admin, { tenantId: cl.tenantId, staffId, role: "finance" });
    await choose(cl, inv);
    const s = await slip({ ...cl, finAcc: both.acc }, inv, held);
    expect(await decideSlip(vendor, c(both), s.id, true, "")).toMatchObject({ ok: false, code: "ERR_APPROVER_IS_REQUESTER", reason: "slip_own" });
    expect((await billView(cl, inv)).withholding!.slip).toMatchObject({ state: "submitted" });
    expect((await decideSlip(vendor, c(FIN), s.id, true, "")).ok).toBe(true);
  });
  it("no slip at the end of the next month: the part is an ordinary open amount again, with one notice; a late slip still counts", async () => {
    const { cl, inv, total, held } = await bill();
    await choose(cl, inv);
    await paidBy(inv, total - held);
    const past = WIB(plus(TODAY, 75));
    expect(await dailyTenant(exec, cl.tenantId, past)).toMatchObject({ reminded: expect.any(Number) });
    await dailyTenant(exec, cl.tenantId, past);
    expect((await h.admin.query(`select kind from vendor_reminders where invoice_id = $1`, [inv])).rows).toEqual([{ kind: "slip_ended" }]);
    expect((await h.admin.query(`select type, recipient_role r from notifications where tenant_id = $1 and subject_id = $2 order by 2`, [cl.tenantId, inv])).rows)
      .toEqual([{ type: "vendor_slip_missing", r: "finance" }, { type: "vendor_slip_missing", r: "owner" }]);
    expect((await h.admin.query(`select vendor_invoice_payable($1, $2) p`, [inv, plus(TODAY, 75)])).rows[0].p).toBe(held);
    const s = await slip(cl, inv, held);
    expect(await decideSlip(vendor, c(FIN), s.id, false, "")).toMatchObject({ ok: false, code: "ERR_INVALID_INPUT" });
    expect((await decideSlip(vendor, c(FIN), s.id, false, "Nomor tidak terbaca")).ok).toBe(true);
    expect((await billView(cl, inv)).withholding!.slip).toMatchObject({ state: "rejected", reason: "Nomor tidak terbaca" });
    const s2 = await slip(cl, inv, held);
    expect((await decideSlip(vendor, c(FIN), s2.id, true, "")).ok).toBe(true);
    expect((await invoices(cl.tenantId))[0].state).toBe("paid");
  });
  it("paid in full and the slip later: the part becomes a credit", async () => {
    const { cl, inv, total, held } = await bill();
    await paidBy(inv, total);
    await choose(cl, inv);
    const s = await slip(cl, inv, held);
    expect((await decideSlip(vendor, c(FIN), s.id, true, "")).ok).toBe(true);
    expect((await view(cl)).credit_balance).toBe(held);
  });
  it("one transfer for two bills that both withhold: each bill gets its part, no reminder is left; an accepted slip that is not needed pays the other open bill", async () => {
    const { cl, inv, total, held } = await bill();
    const next = `${plus(`${TODAY.slice(0, 7)}-28`, 5).slice(0, 7)}-01`;
    await dailyTenant(exec, cl.tenantId, WIB(next));
    const b = (await invoices(cl.tenantId))[1];
    const heldB = Math.round(b.amount_rupiah * 0.02);
    await choose(cl, inv);
    await choose(cl, b.id);
    await paidBy(inv, total - held + b.total_rupiah - heldB);
    expect(await billView(cl, inv)).toMatchObject({ state: "issued", outstanding: held, payable: 0 });
    expect(await billView(cl, b.id)).toMatchObject({ state: "issued", outstanding: heldB, payable: 0 });
    expect(await credits(cl.tenantId)).toEqual([{ kind: "overpayment", a: b.total_rupiah - heldB, r: 0 }]);
    expect(await dailyTenant(exec, cl.tenantId, WIB(plus(b.due, 1)))).toMatchObject({ reminded: 0 });
    // the first bill's slip pays the first bill only: nothing is left for the second one
    const s = await slip(cl, inv, held);
    expect((await decideSlip(vendor, c(FIN), s.id, true, "")).ok).toBe(true);
    expect((await invoices(cl.tenantId)).map((i) => i.state)).toEqual(["paid", "issued"]);
  });
  it("a slip for a bill that was paid in full pays the other open bill, never the part that waits for its own slip", async () => {
    const { cl, inv, total, held } = await bill();
    await paidBy(inv, total);
    const next = `${plus(`${TODAY.slice(0, 7)}-28`, 5).slice(0, 7)}-01`;
    await dailyTenant(exec, cl.tenantId, WIB(next));
    const b = (await invoices(cl.tenantId))[1];
    await choose(cl, inv);
    await choose(cl, b.id);
    const before = await billView(cl, b.id);
    const s = await slip(cl, inv, held);
    expect((await decideSlip(vendor, c(FIN), s.id, true, "")).ok).toBe(true);
    expect((await billView(cl, b.id)).payable).toBe(before.payable - Math.min(held, before.payable));
    expect((await view(cl)).credit_balance).toBe(Math.max(0, held - before.payable));
  });
  it("the slip that never came: later money does not move its date; the same credit pays the rest that is asked again", async () => {
    const { cl, inv, total, held } = await bill();
    await choose(cl, inv);
    // the whole amount although the clinic withholds: the withheld part waits for its slip, the surplus is a credit
    await paidBy(inv, total);
    expect(await billView(cl, inv)).toMatchObject({ state: "issued", outstanding: held, payable: 0 });
    expect(await credits(cl.tenantId)).toEqual([{ kind: "overpayment", a: held, r: held }]);
    const ends = async () => (await h.admin.query(`select to_char(ends_on, 'YYYY-MM-DD') e, lapsed from vendor_withholding_now($1, $2)`, [inv, plus(TODAY, 75)])).rows[0];
    const before = await ends();
    expect(before.lapsed).toBe(true);
    await h.admin.query(`select vendor_billing_spread($1, $2)`, [cl.tenantId, plus(TODAY, 75)]);
    expect(await billView(cl, inv)).toMatchObject({ state: "paid", outstanding: 0 });
    expect(await credits(cl.tenantId)).toEqual([{ kind: "overpayment", a: held, r: 0 }]);
    // a part of it paid after the date: the rest stays asked
    const two = await bill();
    await choose(two.cl, two.inv);
    await paidBy(two.inv, two.total - two.held, plus(TODAY, -100));
    expect((await billView(two.cl, two.inv)).payable).toBe(two.held);
    await paidBy(two.inv, 5);
    expect(await billView(two.cl, two.inv)).toMatchObject({ outstanding: two.held - 5, payable: two.held - 5, withholding: { lapsed: true } });
  });
  it("a waived bill was never paid: its slip makes no credit, neither sent after the waiver nor before it", async () => {
    const waive = async (inv: string) => { // the state a full waiver leaves (vendor_billing_apply_waiver is tested in billing.test.ts)
      await h.admin.query(`update vendor_invoices set state = 'waived', closed_at = clock_timestamp() where id = $1`, [inv]);
    };
    const after = await bill();
    await choose(after.cl, after.inv);
    await waive(after.inv);
    expect(await code(slip(after.cl, after.inv, after.held))).toBe("ERR_VERSION_CONFLICT:invoice_closed");
    const before = await bill();
    await choose(before.cl, before.inv);
    const s = await slip(before.cl, before.inv, before.held);
    await waive(before.inv);
    expect(await decideSlip(vendor, c(FIN), s.id, true, "")).toMatchObject({ ok: false, reason: "invoice_closed" });
    expect((await decideSlip(vendor, c(FIN), s.id, false, "Tagihan sudah dibebaskan")).ok).toBe(true);
    expect(await credits(before.cl.tenantId)).toEqual([]);
  });
  it("taken back: a waiting credit pays the part at once; the same key with another amount or date is refused", async () => {
    const { cl, inv, total, held } = await bill();
    await choose(cl, inv);
    await paidBy(inv, total);
    expect((await view(cl)).credit_balance).toBe(held);
    await takeBack(cl, inv);
    expect(await billView(cl, inv)).toMatchObject({ state: "paid", outstanding: 0 });
    expect((await view(cl)).credit_balance).toBe(0);
    await choose(cl, inv);
    const key = crypto.randomUUID();
    await slip(cl, inv, held - 1, { key, number: "BP-ULANG-1" });
    expect(await code(slip(cl, inv, held, { key, number: "BP-ULANG-1" }))).toBe("ERR_IDEMPOTENCY_CONFLICT:key_reused");
  });
  it("a stale page or a second press takes back only the withholding it showed, never a colleague's newer one", async () => {
    const { cl, inv } = await bill();
    await choose(cl, inv);
    const old = await shownOn(cl, inv);
    const back = (id: string, who: "ownerAcc" | "finAcc" | "apAcc" = "finAcc", role = "finance") => as(cl, who, role, (db) => cancelWithholding(db, inv, id));
    await back(old);
    await back(old); // the answer was lost: the same again
    await choose(cl, inv, undefined, "ownerAcc", "owner");
    const newer = await shownOn(cl, inv);
    await back(old);
    expect(await shownOn(cl, inv)).toBe(newer);
    expect(await code(back(crypto.randomUUID()))).toMatch(/^ERR_NOT_FOUND/);
    const other = await bill();
    await choose(other.cl, other.inv);
    const theirs = await shownOn(other.cl, other.inv);
    expect(await code(as(cl, "finAcc", "finance", (db) => cancelWithholding(db, other.inv, theirs)))).toMatch(/^ERR_NOT_FOUND/); // another clinic's
    expect(await shownOn(other.cl, other.inv)).toBe(theirs);
    await back(newer);
    expect((await billView(cl, inv)).withholding).toBeNull();
  });
  it("the choice can be taken back before a slip; the rate follows the vendor's letter and ends with it", async () => {
    const { cl, inv, total, amount } = await bill();
    await choose(cl, inv);
    await takeBack(cl, inv);
    expect((await billView(cl, inv))).toMatchObject({ payable: total, withholding: null });
    await decided(ask({ kind: "income_tax", payload: { rate_bp: 50, valid_until: TODAY }, evidence: "SURAT-KETERANGAN-UJI", effectiveFrom: TODAY, ...TAX }));
    expect(await choose(cl, inv)).toMatchObject({ amount: Math.round(amount * 0.005) });
    const on = async (d: string) => (await h.admin.query(`select rate_bp from vendor_income_tax_on($1)`, [d])).rows[0].rate_bp;
    expect([await on("2025-12-31"), await on(TODAY), await on(plus(TODAY, 1))]).toEqual([null, 50, 200]);
    // chosen after the payment: the rate of the day it was paid (2% yesterday), not today's letter
    const paid = await bill();
    await paidBy(paid.inv, paid.total, plus(TODAY, -1));
    expect(await choose(paid.cl, paid.inv)).toMatchObject({ amount: paid.held });
  });
  it("two tabs: Bayar from a stale page refuses when payable changed without calling the provider; replay still returns the attempt", async () => {
    const { cl, inv, total } = await bill();
    const { amount: withheld } = await choose(cl, inv);
    const ctx = await resolveContext(app, cl.ownerAcc, { tenantId: cl.tenantId, actingRole: "owner" });
    const port = mockAutolarisPort();
    expect(await code(bayar(app, unbound, ctx, port, { key: crypto.randomUUID(), invoiceId: inv, channel: "VABNI", payer: PAYER, seen: total }))).toBe("ERR_VERSION_CONFLICT:payable_changed");
    expect(port.count("create")).toBe(0);
    expect((await h.admin.query(`select count(*)::int n from vendor_payment_attempts where invoice_id = $1`, [inv])).rows[0].n).toBe(0);
    const key = crypto.randomUUID();
    const ok = await bayar(app, unbound, ctx, port, { key, invoiceId: inv, channel: "VABNI", payer: PAYER, seen: total - withheld });
    expect(ok).toMatchObject({ state: "pending", replayed: false });
    expect(port.count("create")).toBe(1);
    const replay = await bayar(app, unbound, ctx, port, { key, invoiceId: inv, channel: "VABNI", payer: PAYER, seen: total });
    expect(replay).toMatchObject({ attemptId: ok.attemptId, replayed: true });
    expect(port.count("create")).toBe(1);
  });
});
