// HYG-AUDIT-104, local presentation demo only: Tagihan Server (server fee billing, BILL-31) through the application's own
// writers on the demo clock: the issuer (first invoice prorated from go-live, then on the 1st, due on the 10th), Bayar and Advice
// through the in-process AutoLaris mock (no live call), the reminder job, and a fee change by maker-checker (vendor finance asks,
// the Platform Owner approves, the executor applies).
//
// The one documented exception to "writers only" (docs/demo-local.md, Tagihan Server): issuance, Bayar and "paid" are gated on
// policies the owner has not decided (Q-16: who bears the channel fee, the tax treatment; the vendor's own tax status; Q-13: which
// AutoLaris Advice status means settled). They have no writer by design, so a real database keeps billing closed. The local demo
// database alone gets placeholder values on the owner connection, each labelled DEMO; nothing in seed.ts, staging or production
// does this, and the placeholders decide nothing.
import type pg from "pg";
import { resolveContext } from "../../src/modules/org/identity.ts";
import { applyFeeChange, bayar, issue, reminders, runAdvice } from "../../src/modules/vendor/billing/billing.ts";
import { decideBilling, requestBilling } from "../../src/modules/vendor/billing/console.ts";
import { adviceSettled, SETTLED_STATUS } from "../../src/modules/vendor/billing/fixtures.ts";
import { mockAutolarisPort, type MockAutolaris } from "../../src/modules/vendor/billing/mock.ts";
import { addDays } from "./history-plan.ts";

export const Q16_FEE_BEARER_REF = "DEMO: Q-16 belum diputuskan (placeholder demo lokal, bukan keputusan)";
export const Q16_TAX_TREATMENT_REF = "DEMO: Q-16 perlakuan pajak belum diputuskan (placeholder demo lokal)";
export const VENDOR_TAX_EVIDENCE_REF = "DEMO: status pajak vendor belum diputuskan (placeholder demo lokal)";
export const Q13_SETTLED_EVIDENCE_REF = "DEMO: Q-13 status Advice belum dikonfirmasi (placeholder demo lokal)";

// The placeholders (owner connection; the guard triggers allow exactly these columns). channel_fee_bearer is 'tenant', not the
// 'vendor' the round-2 brief named: Bayar refuses every bearer but 'tenant' (vendor_billing_bayar_begin: fee_policy_unsupported;
// T-103 "vendor-bears not built"), so with 'vendor' no invoice could be paid through the writers. The vendor profile is marked
// non-PKP with a placeholder evidence reference (VAT 0), and the mock's settled Advice status (fixtures.ts SETTLED_STATUS) is a
// confirmed `settled` rule.
export async function openBillingGates(owner: pg.Pool): Promise<void> {
  await owner.query(`update public.vendor_billing_policy set channel_fee_bearer = 'tenant', fee_bearer_ref = $1, tax_treatment_ref = $2 where id = 1`, [
    Q16_FEE_BEARER_REF,
    Q16_TAX_TREATMENT_REF,
  ]);
  await owner.query(`update public.vendor_profile set is_pkp = false, pkp_effective_from = null, tax_evidence_ref = $1 where id = 1`, [VENDOR_TAX_EVIDENCE_REF]);
  await owner.query(
    `insert into public.autolaris_settlement_rules (meaning, status, confirmed, flag, evidence_ref) values ('settled', $1, true, 'pending_q13', $2)
     on conflict on constraint autolaris_settlement_rules_key do nothing`,
    [SETTLED_STATUS, Q13_SETTLED_EVIDENCE_REF],
  );
}

// `unpaidIssueDate`: the one invoice this tenant leaves unpaid (lateInvoiceIssueDate), so the demo shows it overdue.
export type BillingTenant = { id: string; ownerAccountId: string; ownerName: string; ownerEmail: string; unpaidIssueDate?: string | null };

// The late payer's unpaid invoice: the newest one already due before today, by the issuer's calendar (BILL-31: the first invoice
// issued at go-live and due ten days later, then one issued on each 1st and due on the 10th). Exactly one overdue invoice on any
// seed day; null when nothing is due yet.
export function lateInvoiceIssueDate(goLive: string, today: string): string | null {
  let pick = addDays(goLive, 10) < today ? goLive : null;
  const next = (ymd: string) => {
    const d = new Date(`${ymd.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + 1);
    return d.toISOString().slice(0, 10);
  };
  for (let m = next(goLive); m <= today; m = next(m)) if (`${m.slice(0, 8)}10` < today) pick = m;
  return pick;
}
export type BillingSummary = { issued: number; paid: number; overdue: number; reminders: number; feeVersions: number };

export class DemoBilling {
  readonly port: MockAutolaris = mockAutolarisPort();
  private readonly tenants = new Map<string, BillingTenant>();
  readonly summary: BillingSummary = { issued: 0, paid: 0, overdue: 0, reminders: 0, feeVersions: 0 };
  constructor(
    private readonly owner: pg.Pool,
    private readonly app: pg.Pool,
    private readonly vendor: pg.Pool,
    private readonly executor: pg.Pool,
    private readonly key: () => string,
  ) {}

  add(t: BillingTenant): void {
    this.tenants.set(t.id, t);
  }

  // The scheduler's daily steps (executor login, no tenant context): issue what is due, then the reminder job.
  async daily(now = new Date()): Promise<void> {
    this.summary.issued += await issue(this.executor, now);
    this.summary.reminders += await reminders(this.executor, now);
  }

  // Owners pay their open invoices a few days after issue (Bayar through the mock, then the Advice worker settles them), except a
  // tenant's `unpaidIssueDate` invoice, which stays open (Lewat jatuh tempo, with the reminder job's reminders).
  async payDue(ymd: string, afterDays: number, advance: (seconds: number) => void): Promise<void> {
    const open = (
      await this.owner.query<{ id: string; tenant_id: string; issue_date: string; total_rupiah: number }>(
        `select id, tenant_id, issue_date::text, total_rupiah from public.vendor_invoices where state = 'issued' order by issue_date, number`,
      )
    ).rows;
    for (const inv of open) {
      const t = this.tenants.get(inv.tenant_id);
      if (!t || inv.issue_date === t.unpaidIssueDate) continue;
      const age = (Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${inv.issue_date}T00:00:00Z`)) / 86_400_000;
      if (age < afterDays) continue;
      const ctx = await resolveContext(this.app, t.ownerAccountId, { tenantId: t.id, actingRole: "owner" });
      const channel = this.summary.paid % 2 === 0 ? "QRIS" : "VABNI";
      const b = await bayar(this.app, this.executor, ctx, this.port, {
        key: this.key(),
        invoiceId: inv.id,
        channel,
        payer: { id: t.ownerAccountId, name: t.ownerName, phone: "+6281100009001", email: t.ownerEmail },
      });
      if (b.state !== "pending") throw new Error(`billing: Bayar for ${inv.id} is ${b.state}`);
      // The payer pays within minutes; the Advice worker reads it on its next run (advice_next_at = +1 minute).
      advance(180);
      const amount = (await this.owner.query<{ a: number }>(`select amount_rupiah as a from public.vendor_payment_attempts where id = $1`, [b.attemptId])).rows[0].a;
      this.port.next("advice", adviceSettled(amount));
      const r = await runAdvice(this.executor, this.port);
      if (r.settled !== 1) throw new Error(`billing: Advice did not settle ${inv.id} (${JSON.stringify(r)})`);
      this.summary.paid++;
      advance(60);
    }
  }

  // A changed fee version by maker-checker: vendor finance asks, the Platform Owner approves, the executor applies it from next month.
  async changeFee(
    finance: { token: string; ip: string },
    po: { token: string; ip: string },
    tenantId: string,
    amountRupiah: number,
    effectiveMonth: string,
    reason: string,
  ): Promise<void> {
    const req = await requestBilling(this.vendor, finance, tenantId, { kind: "server_fee_change", amountRupiah, effectiveMonth }, reason);
    if (!req.ok) throw new Error(`billing: fee change request refused: ${req.code} ${req.reason ?? ""}`);
    const d = await decideBilling(this.vendor, po, req.data.id, true, "Disetujui: kontrak tahunan demo");
    if (!d.ok) throw new Error(`billing: fee change decision refused: ${d.code} ${d.reason ?? ""}`);
    await applyFeeChange(this.executor, req.data.id, tenantId);
    this.summary.feeVersions++;
  }

  async finish(): Promise<BillingSummary> {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    this.summary.overdue = (
      await this.owner.query<{ n: number }>(`select count(*)::int as n from public.vendor_invoices where state = 'issued' and due_date < $1::date`, [today])
    ).rows[0].n;
    return this.summary;
  }
}
