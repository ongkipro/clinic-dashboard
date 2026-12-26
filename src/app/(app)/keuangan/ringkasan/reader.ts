// Ringkasan Keuangan reader wiring (UX-22 ▸ Ringkasan, PR-33f; T-114 slice 2). FinanceSummaryData from EXISTING granted readers only,
// with the authority they already have (owner / finance / auditor; no role expansion, no migration):
//   subledger_rollforward (0121) → the roll-forwards (opening / terms / closing, each only when complete), gateway clearing, write-offs,
//                                  the K5 expiry slice (0478: the same movements, so K5 is not read a second time)
//   dashboard_kpi (0126)         → K1 per method − cash refunds, K2, K3 (+ its refund part), K4 aging (complete or unavailable),
//                                  K6, K17 owed
//   commission_batches_list (0102) → batches per state — tenant-wide only (it has no branch filter)
//   payable_overview (0084)       → supplier payables due in the 7 days from today, and overdue
//   cash_shift_list (0101)        → open shifts and escalated counts
// Rules:
// - rupiah keep their sign (a refund, a write-off, a negative owed) and are never summed across units;
// - K4 is shown only when dashboard_kpi vouches it complete; otherwise every bucket is unavailable with the undated-cancellation count;
// - K17 per branch: a batch paid since 0269 has its branches, one from before it has none. A branch's figure comes from the consolidated answer
//   (k17ForBranch) and is unavailable while a payment has no branch; no allocation is guessed. The batch list stays clinic-wide;
// - a figure a reader refuses for the role is unavailable ("Tidak tersedia untuk peran ini"); a branch outside scope propagates;
// - links go only to built pages a role can open, with the summary's own ?dari=&sampai=&cabang= (F1-12, F1-05; HYG-AUDIT-1): K1 and each
//   method → Mutasi (finance only, its page guard), K2 / K3 → Laporan Penjualan (nav O F M), every Kewajiban link keeps the period and branch;
// - the reconciliation cue counts recon_report items (owner / finance / auditor, this page's readers) → Rekonsiliasi for the same period;
// - pending settlement is the gateway_clearing closing at the period end: finance records each payout since 0174 (Setoran QRIS/EDC,
//   HYG-AUDIT-37, DEC-169), so what stays in clearing is what no payout covers yet. An incomplete closing is unavailable, never Rp0.
import type pg from "pg";
import { CommandError } from "../../../../lib/command";
import { kpi, type K4Extra } from "../../../../modules/reporting/dashboards/dashboards";
import { rollforward, type Rollforward } from "../../../../modules/accounting/subledgers/subledgers";
import { listBatches } from "../../../../modules/commission/commission";
import { payableOverview } from "../../../../modules/purchasing/payables/payables";
import { refundsToPay } from "../../../../modules/cashier/refunds/refunds";
import { listShifts } from "../../../../modules/cashier/shifts/shifts";
import { readRecon } from "../../../../modules/accounting/recon/report";
import { k17ForBranch } from "../../ringkasan/owner/consume";
import type { Amount, BatchState, FinanceSummaryData, Method, Roll, RollLedger } from "./model";
import { logFailure } from "../../../../lib/log";

export const FORBIDDEN = "Tidak tersedia untuk peran ini";
export const REASON = {
  k4Incomplete: (n: number) => `${n} pembatalan tanpa tanggal, jadi umur piutang belum bisa dihitung`,
  k17Branch: "Komisi terutang di sini dihitung untuk seluruh klinik; lihat Semua Cabang",
  batchesBranch: "Batch komisi berlaku untuk semua cabang",
  openingIncomplete: "Riwayat sebelum memakai aplikasi belum lengkap",
} as const;
// built destinations only (Panel 2 slice-1 decision)
export const HREF = {
  kewajiban: "/keuangan/kewajiban", piutang: "/piutang", komisi: "/komisi", utang: "/pembelian/utang", shifts: "/kasir/tutup", ledger: "/keuangan/buku-besar",
} as const;

const value = (rp: number): Amount => ({ state: "value", rp });
const off = (reason: string): Amount => ({ state: "unavailable", reason });
const n = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : 0);
const ROLLS: RollLedger[] = ["paid_not_delivered", "package_liability", "patient_balance", "booking_dp", "receivables", "commission_payable"];
const METHODS = new Set<Method>(["cash", "petty_cash", "bank", "qris", "qris_manual", "edc", "va", "payment_link", "transfer", "paylater", "voucher"]);

async function part<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T | "forbidden"> {
  await db.query("savepoint ringkasan_keuangan");
  try {
    const r = await fn();
    await db.query("release savepoint ringkasan_keuangan");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint ringkasan_keuangan");
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return "forbidden";
    throw e;
  }
}

// The summary's own window as a query string, so a drill-down opens the same period and branch (F1-05).
export const windowQuery = (w: { from: string; to: string; branchId?: string | null }) =>
  new URLSearchParams({ dari: w.from, sampai: w.to, ...(w.branchId ? { cabang: w.branchId } : {}) }).toString();

// One sub-ledger roll-forward → the view's Roll (pure): opening / closing only when the reader says complete.
export function rollFrom(ledger: RollLedger, rf: Rollforward, q?: string): Roll {
  const r = rf.ledgers[ledger];
  return {
    ledger,
    opening: r.opening_complete ? value(n(r.opening)) : off(REASON.openingIncomplete),
    movements: Object.entries(r.terms).map(([term, rp]) => ({ term, rp: n(rp) })),
    closing: r.closing_complete ? value(n(r.closing)) : off(REASON.openingIncomplete),
    href: `${HREF.kewajiban}${q ? `?${q}` : ""}#h-${ledger}`,
  };
}

// Money the payment providers still owe (pure): the clearing balance no recorded payout covers.
export const pendingFrom = (rf: Rollforward): Amount =>
  (rf.ledgers.gateway_clearing.closing_complete ? value(n(rf.ledgers.gateway_clearing.closing)) : off(REASON.openingIncomplete));

// The expiry slice of K5 (pure): a database without 0478 does not answer it, and that is unavailable, never Rp0.
export const expiryFrom = (rf: Pick<Rollforward, "packages_expiring_30">): Amount =>
  (Number.isSafeInteger(rf.packages_expiring_30) ? value(rf.packages_expiring_30) : off("Data belum bisa dibaca"));

// K1 per method (pure) from dashboard_kpi k1 by_dim: method dims are receipts; cash_refund / dp_refund are the (negative) cash-outs,
// shown as a positive refund that k1Total subtracts — so Σ methods − refunds equals the reader's signed total.
export function k1From(r: { by_dim: Record<string, unknown> } | "forbidden"): FinanceSummaryData["k1"] {
  if (r === "forbidden") return { methods: [{ method: "cash", amount: off(FORBIDDEN) }], refundsCash: off(FORBIDDEN) };
  return {
    methods: Object.entries(r.by_dim).filter(([d]) => METHODS.has(d as Method)).sort(([a], [b]) => a.localeCompare(b))
      .map(([d, amt]) => ({ method: d as Method, amount: value(n(amt)) })),
    refundsCash: value(-(n(r.by_dim.cash_refund) + n(r.by_dim.dp_refund))),
  };
}

// K4 aging (pure): complete → the four buckets (a real 0 stays Rp0); incomplete / refused → every bucket unavailable.
export function k4From(r: { by_dim: Record<string, unknown>; extra: unknown } | "forbidden"): FinanceSummaryData["k4"]["aging"] {
  if (r === "forbidden") return { d0_30: off(FORBIDDEN), d31_60: off(FORBIDDEN), d61_90: off(FORBIDDEN), d90: off(FORBIDDEN) };
  const x = r.extra as K4Extra | null;
  if (!x || x.complete !== true) {
    const why = off(REASON.k4Incomplete(n(x?.undated_cancellations)));
    return { d0_30: why, d31_60: why, d61_90: why, d90: why };
  }
  const b = (k: string) => value(n(r.by_dim[k]));
  return { d0_30: b("0-30"), d31_60: b("31-60"), d61_90: b("61-90"), d90: b(">90") };
}

export type FinanceWindow = { from: string; to: string; branchId?: string | null };

// F1-12: the page's drill-downs to the pages built after T-114, added by the page core (financeIn) for the acting role; a data-only caller
// gets none. Each link only for a role whose page guard admits it: K1 and each method → Mutasi Pembayaran (finance only, mutasi/server.ts),
// else K1 → Laporan Penjualan (its nav row O F M; it holds K1 for the same window); K2 / K3 → Laporan Penjualan; the reconciliation cue →
// Rekonsiliasi (rekon/load.ts READERS: owner, finance, auditor).
// lazy: a hand-typed future ?sampai= opens Mutasi's not-found (it refuses future days); the page's own filter never produces one.
export function withLinks(d: FinanceSummaryData, w: FinanceWindow, may: { mutasi: boolean; sales: boolean; rekon: boolean; settlement?: string }): FinanceSummaryData {
  const q = windowQuery(w);
  const sales = may.sales ? `/laporan/penjualan?${q}` : undefined;
  const mutasi = may.mutasi ? `/keuangan/mutasi?${q}` : undefined;
  return {
    ...d,
    gatewayPending: { ...d.gatewayPending, href: may.settlement },
    k1: { ...d.k1, methods: d.k1.methods.map((m) => (mutasi && m.amount.state === "value" ? { ...m, href: mutasi } : m)), href: mutasi ?? sales },
    k2: { ...d.k2, href: sales },
    k3: { ...d.k3, href: sales },
    cues: { ...d.cues, reconHref: may.rekon ? `/keuangan/rekon?${q}` : undefined },
  };
}

export async function readFinanceSummary(db: pg.ClientBase, w: FinanceWindow): Promise<FinanceSummaryData> {
  const branchId = w.branchId ?? null;
  const k = (id: "k1" | "k2" | "k3" | "k4" | "k6" | "k17") => part(db, () => kpi(db, { kpi: id, from: w.from, to: w.to, branchId: id === "k17" ? null : branchId }));
  const rf = await part(db, () => rollforward(db, { from: w.from, to: w.to, branchId }));
  const [k1, k2, k3, k4, k6, k17] = [await k("k1"), await k("k2"), await k("k3"), await k("k4"), await k("k6"), await k("k17")];
  const batches = branchId ? null : await part(db, () => listBatches(db));
  const payables = await part(db, () => payablesFor(db, branchId));
  const shifts = await part(db, () => listShifts(db, { branchId }));
  // F1-12: the reconciliation differences of the same window (recon_report admits owner / finance / auditor: this page's readers). A
  // refusal hides the cue (null), never a 0; a reconciliation fault is said (reconFailed: silence would read as "no difference") and never fails
  // this page — but another tenant's branch still propagates as not-found (TEN-1).
  const recon = await part(db, () => readRecon(db, { from: w.from, to: w.to, branchId })).catch((e: unknown) => {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") throw e;
    logFailure("keuangan/ringkasan: recon reader failed", e);
    return "failed" as const;
  });

  const toPay = await refundsToPay(db, branchId); // now, whatever the period says
  const q = windowQuery(w);
  const money = (r: { total: number | null } | "forbidden"): Amount => (r === "forbidden" ? off(FORBIDDEN) : value(r.total === null ? 0 : n(r.total)));
  const rec = rf === "forbidden" ? null : rf.ledgers.receivables;
  return {
    // K1 per method from dashboard_kpi k1 (the K1 definition itself): method dims are receipts; cash_refund / dp_refund are the negative
    // cash-outs. Σ methods − refunds = the reader's total, signed. The Mutasi / Laporan links are the page's (withLinks).
    k1: k1From(k1),
    gatewayPending: { amount: rf === "forbidden" ? off(FORBIDDEN) : pendingFrom(rf), count: null },
    k2: { amount: money(k2) },
    k3: { amount: money(k3) },
    k4: { aging: k4From(k4), href: HREF.piutang },
    k5: { packageExpiry30: rf === "forbidden" ? off(FORBIDDEN) : expiryFrom(rf), href: `${HREF.kewajiban}?${q}` },
    k6: { amount: money(k6), href: `${HREF.kewajiban}?${q}#h-patient_balance` },
    rolls: rf === "forbidden" ? [] : ROLLS.map((l) => rollFrom(l, rf, q)),
    // signed as the books carry them: a refund (sale value refunded, excl. VAT, from K3) and a write-off reduce, so they are negative
    refundsWriteOffs: {
      refunds: k3 === "forbidden" ? off(FORBIDDEN) : value(n(k3.by_dim.refund)),
      writeOffs: rec ? value(n(rec.terms.written_off)) : off(FORBIDDEN),
      href: HREF.piutang,
    },
    commission: {
      owed: k17 === "forbidden" ? off(FORBIDDEN)
        : k17.branch_id ? off(REASON.k17Branch) // the reader bound a manager to its branch: a payment without a branch would be missing unseen
        : branchId ? k17ForBranch(k17, branchId) : value(k17.total === null ? 0 : n(k17.total)),
      staffDebt: rf === "forbidden" ? 0 : n(rf.ledgers.staff_receivable?.closing), // beside it, never taken off it
      batches: batches && batches !== "forbidden" ? batchStates(batches.batches) : [],
      batchesUnavailable: branchId ? REASON.batchesBranch : batches === "forbidden" ? FORBIDDEN : undefined,
      href: HREF.komisi,
    },
    payables: payables === "forbidden" ? { due7: off(FORBIDDEN), overdue: off(FORBIDDEN), href: HREF.utang } : sumPayables(payables.map(payableAmounts)),
    cues: {
      openShifts: shifts === "forbidden" ? null : shifts.rows.filter((s) => s.state !== "closed").length,
      shiftVariance: shifts === "forbidden" ? null : shifts.rows.filter((s) => s.state === "pending_approval").length,
      reconDiffs: recon === "forbidden" || recon === "failed" ? null : recon.items.filter((i) => i.kind !== "queued" && i.kind !== "stuck").length,
      ...(recon === "failed" ? { reconFailed: true } : recon === "forbidden" ? {} : { reconQueued: recon.items.filter((i) => i.kind === "queued").length, reconStuck: recon.stuck }),
      shiftHref: HREF.shifts,
      refundsToPay: { n: toPay, href: `/piutang?${new URLSearchParams({ lihat: "refund", status: "siap", ...(branchId ? { cabang: branchId } : {}) })}` },
    },
  };
}

function sumPayables(xs: FinanceSummaryData["payables"][]): FinanceSummaryData["payables"] {
  const add = (k: "due7" | "overdue") => xs.reduce<Amount>((t, x) => (t.state === "value" && x[k].state === "value" ? value(t.rp + x[k].rp) : t.state === "value" ? x[k] : t), value(0));
  return { due7: add("due7"), overdue: add("overdue"), href: HREF.utang };
}

export function batchStates(bs: { state: BatchState; net_payable: number }[]): FinanceSummaryData["commission"]["batches"] {
  const order: BatchState[] = ["draft", "pending_approval", "approved", "paid"];
  return order.map((s) => {
    const xs = bs.filter((b) => b.state === s);
    // a draft has no lines yet: its figure is fixed when it is sent, so it is not Rp0
    return { state: s, count: xs.length, amount: s === "draft" ? off("Dihitung saat diajukan") : value(xs.reduce((t, b) => t + n(b.net_payable), 0)) };
  }).filter((b) => b.count > 0);
}

// payable_overview reads one branch (a tenant-wide role must name it; a manager gets its active branch). Consolidated = the exact sum over
// the tenant's branches (a sum of per-branch figures, not an allocation); tried as-is first so a manager's own branch still reads.
type PayOv = Awaited<ReturnType<typeof payableOverview>>;
async function payablesFor(db: pg.ClientBase, branchId: string | null): Promise<PayOv[]> {
  if (branchId) return [await payableOverview(db, branchId)];
  await db.query("savepoint ringkasan_utang");
  try {
    const one = await payableOverview(db, null);
    await db.query("release savepoint ringkasan_utang");
    return [one];
  } catch (e) {
    await db.query("rollback to savepoint ringkasan_utang");
    if (!(e instanceof CommandError && e.code === "ERR_NOT_FOUND")) throw e;
  }
  const ids = (await db.query<{ id: string }>(`select id from branches order by code`)).rows.map((r) => r.id);
  const out: PayOv[] = [];
  for (const id of ids) out.push(await payableOverview(db, id));
  return out;
}

function payableAmounts(p: { today: string; invoices: { outstanding: number; due_date: string; overdue: boolean; state: string }[] }): FinanceSummaryData["payables"] {
  // the same seven days, today included, as "7 hari ini" of Uang Keluar 30 Hari on this page
  const in7 = new Date(Date.parse(`${p.today}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  const open = p.invoices.filter((i) => i.state === "open");
  return {
    due7: value(open.filter((i) => !i.overdue && i.due_date.slice(0, 10) <= in7).reduce((t, i) => t + n(i.outstanding), 0)),
    overdue: value(open.filter((i) => i.overdue).reduce((t, i) => t + n(i.outstanding), 0)),
    href: HREF.utang,
  };
}
