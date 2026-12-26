// Mutasi Pembayaran core reader (UX-22 ▸ Mutasi, 19 §2.11, PR-33f).
// Uses dashboard_kpi('k1', from, to, branch, detail=true) as single source of truth so
// Σ rows === total and Σ rows per dim === by_dim by construction, matching Ringkasan Keuangan K1.
// No `server-only` so DB unit tests and DEL-2 isolation cases run the exact same reader.
import type pg from "pg";
import { isCalendarDate } from "../../../../modules/accounting/subledgers/subledgers";
import { kpi, type KpiResult } from "../../../../modules/reporting/dashboards/dashboards";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MutasiFilters = {
  from: string;
  to: string;
  branchId: string | null;
};

export type MutasiFilterResult =
  | { ok: true; filters: MutasiFilters }
  | { ok: false; reason: "bad-branch" | "bad-date" };

export type MutasiMethodRow = {
  dim: string;
  amount: number;
};

export type MutasiBranchRow = {
  branchId: string;
  branchName: string;
  amount: number;
};

export type MutasiDetailRow = {
  day: string;
  branchId: string;
  branchName: string;
  dim: string;
  amount: number;
  sourceKind: string;
  sourceId: string;
  sourceRef: string; // "Struk <number>", "Refund <number of the bill>", "Pencairan saldo" or "DP dikembalikan"
  href?: string; // the payment's receipt (UX-15) or the refund, when it is readable
  machineId?: string; // the EDC machine or QRIS sticker it was paid with, where somebody said which
};

/** What the page shows of the period: one method, one machine, a receipt number or a part of it. The sums per method stay those of the whole period, because they are the filter. */
export type MutasiNarrow = { method: string | null; machine: string | null; receipt: string | null };
export function parseNarrow(sp: Record<string, string | string[] | undefined>): MutasiNarrow {
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  return { method: /^[a-z_]{2,30}$/.test(s("metode")) ? s("metode") : null, machine: UUID.test(s("mesin")) ? s("mesin") : null, receipt: s("struk").replace(/^struk\s+/i, "").slice(0, 40) || null };
}
export const narrowRows = (rows: MutasiDetailRow[], n: MutasiNarrow) => rows.filter((r) =>
  (!n.method || r.dim === n.method) && (!n.machine || r.machineId === n.machine) && (!n.receipt || (r.sourceKind === "payment" && r.sourceRef.toUpperCase().includes(n.receipt.toUpperCase()))));
/** A receipt number that is not in the period shown: where it is instead, the newest first. */
export type FoundReceipt = { id: string; number: string; day: string };
export async function receiptElsewhere(db: pg.ClientBase, receipt: string): Promise<FoundReceipt[]> {
  return (await db.query<FoundReceipt>(
    `select r.id, r.number, to_char(p.at at time zone b.timezone, 'YYYY-MM-DD') as day from receipts r join branches b on b.tenant_id = r.tenant_id and b.id = r.branch_id
       join lateral (select min(y.received_at) as at from payments y where y.tenant_id = r.tenant_id and y.receipt_id = r.id) p on p.at is not null
      where strpos(upper(r.number), upper($1)) > 0 order by p.at desc limit 3`, [receipt])).rows;
}

export type MutasiData = {
  from: string;
  to: string;
  branchId: string | null;
  total: number;
  byMethod: MutasiMethodRow[];
  byBranch: MutasiBranchRow[];
  rows: MutasiDetailRow[];
  branches: { id: string; name: string }[];
  raw: KpiResult;
};

export const todayJakarta = (now: Date = new Date()) =>
  now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

export function parseMutasiFilters(
  sp: Record<string, string | string[] | undefined>,
  now: Date = new Date(),
): MutasiFilterResult {
  if (Array.isArray(sp.cabang)) return { ok: false, reason: "bad-branch" };
  if (Array.isArray(sp.dari) || Array.isArray(sp.sampai)) return { ok: false, reason: "bad-date" };
  const rawFrom = typeof sp.dari === "string" ? sp.dari.trim() : "";
  const rawTo = typeof sp.sampai === "string" ? sp.sampai.trim() : "";
  const rawBranch = typeof sp.cabang === "string" ? sp.cabang.trim() : "";

  if (rawBranch !== "" && !UUID.test(rawBranch)) {
    return { ok: false, reason: "bad-branch" };
  }
  if (rawFrom !== "" && !isCalendarDate(rawFrom)) {
    return { ok: false, reason: "bad-date" };
  }
  if (rawTo !== "" && !isCalendarDate(rawTo)) {
    return { ok: false, reason: "bad-date" };
  }

  const today = todayJakarta(now);
  const from = rawFrom || `${today.slice(0, 8)}01`;
  const to = rawTo || today;
  if (from > today || to > today || to < from || (Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) {
    return { ok: false, reason: "bad-date" };
  }
  return {
    ok: true,
    filters: { from, to, branchId: rawBranch || null },
  };
}

export async function loadMutasiIn(db: pg.ClientBase, filters: MutasiFilters): Promise<MutasiData> {
  const branches = (
    await db.query<{ id: string; name: string }>(
      `select id, name from branches order by created_at asc, id asc`,
    )
  ).rows;
  const branchNames = new Map(branches.map((b) => [b.id, b.name]));

  const res = await kpi(db, {
    kpi: "k1",
    from: filters.from,
    to: filters.to,
    branchId: filters.branchId,
    detail: true,
  });

  const byMethod: MutasiMethodRow[] = Object.entries(res.by_dim ?? {})
    .filter(([, amount]) => amount !== 0)
    .sort((a, b) => b[1] - a[1])
    .map(([dim, amount]) => ({ dim, amount }));

  const byBranch: MutasiBranchRow[] = Object.entries(res.by_branch ?? {})
    .map(([branchId, dims]) => ({
      branchId,
      branchName: branchNames.get(branchId) ?? "Cabang",
      amount: Object.values(dims).reduce((sum, v) => sum + v, 0),
    }))
    .filter((b) => b.amount !== 0)
    .sort((a, b) => a.branchName.localeCompare(b.branchName));

  // A refund is named by the bill it belongs to and leads to its own page; a returned booking deposit has no page.
  const refundIds = (res.rows ?? []).filter((r) => r.source_kind === "refund").map((r) => r.source_id);
  const refunds = new Map(refundIds.length === 0 ? [] : (await db.query<{ id: string; payout: boolean; number: string | null }>(
    `select r.id, r.invoice_id is null as payout, i.number from refunds r left join invoices i on i.tenant_id = r.tenant_id and i.id = r.invoice_id where r.id = any($1::uuid[])`, [refundIds],
  )).rows.map((r) => [r.id, r] as const));
  // F1-04: a payment is named by its receipt number and links to the receipt (the recon page's lookup, payment → receipt_id); finance reads
  // payments and receipts tenant-wide (kasir_readable). Ids are UUIDv7, so within a day a later one is a later movement.
  const payIds = [...new Set((res.rows ?? []).filter((r) => r.source_kind === "payment").map((r) => r.source_id))];
  const receipts = new Map(
    payIds.length === 0 ? [] : (await db.query<{ id: string; receipt_id: string; number: string }>(
      `select p.id, p.receipt_id, r.number from payments p join receipts r on r.tenant_id = p.tenant_id and r.id = p.receipt_id where p.id = any($1::uuid[])`,
      [payIds],
    )).rows.map((r) => [r.id, r] as const),
  );
  // a later choice takes the place of an earlier one
  const machines = new Map(payIds.length === 0 ? [] : (await db.query<{ payment_id: string; machine_id: string }>(
    `select distinct on (payment_id) payment_id, machine_id from payment_machine_uses where payment_id = any($1::uuid[]) order by payment_id, chosen_at desc, id desc`, [payIds],
  )).rows.map((r) => [r.payment_id, r.machine_id] as const));
  const rows: MutasiDetailRow[] = (res.rows ?? [])
    .map((r) => {
      const rc = r.source_kind === "payment" ? receipts.get(r.source_id) : undefined;
      return {
        day: r.day,
        branchId: r.branch_id ?? "",
        branchName: r.branch_id ? (branchNames.get(r.branch_id) ?? "Cabang") : "-",
        dim: r.dim,
        amount: r.amount,
        sourceKind: r.source_kind,
        sourceId: r.source_id,
        sourceRef: rc ? `Struk ${rc.number}` : refunds.get(r.source_id)?.payout ? "Pencairan saldo" : r.source_kind === "refund" ? ["Refund", refunds.get(r.source_id)?.number].filter(Boolean).join(" ") : r.source_kind === "booking_deposit" ? "DP dikembalikan" : "Pembayaran",
        ...(machines.has(r.source_id) ? { machineId: machines.get(r.source_id) } : {}),
        ...(rc ? { href: `/kasir/struk/${rc.receipt_id}` } : refunds.has(r.source_id) ? { href: `/piutang/refund/${r.source_id}` } : {}),
      };
    })
    .sort((a, b) => (a.day === b.day ? b.sourceId.localeCompare(a.sourceId) : b.day.localeCompare(a.day)));

  return {
    from: filters.from,
    to: filters.to,
    branchId: filters.branchId,
    total: res.total ?? 0,
    byMethod,
    byBranch,
    rows,
    branches,
    raw: res,
  };
}
