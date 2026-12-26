// Laporan (UX-38, PR-95; T-116): the page-data core shared by /laporan/{penjualan,perawatan,pasien,staf,operasional,stok,marketing}.
// It reads the period through loadReport (the integrated readers decide role, tenant and branch scope per KPI) and composes the props and
// state of the presentational ReportView. No `server-only`: data.ts gates the role first; this core is what the isolation cases run.
// Who may open a report is the nav's role list for its page (NAV-1, 19 §2); inside it, a KPI the role may not read is "Tidak tersedia untuk
// peran ini" (07 Dashboards), and a report where nothing is readable is the permission state. Periods are local days, ≤ 366 days.
import type pg from "pg";
import type { Role } from "../../../../auth/policy";
import { NAV } from "../../../../components/shell/nav";
import { CommandError } from "../../../../lib/command";
import { mayOpen } from "../../../../lib/may-open";
import { isCalendarDate } from "../../../../modules/accounting/ledger/ledger";
import { kpi, type K18Extra } from "../../../../modules/reporting/dashboards/dashboards";
import { REPORTS, type ReportId } from "../../../../modules/reporting/reports/dictionary";
import { loadReport } from "../../../../modules/reporting/reports/live";
import { count, type Metric, money } from "../../../../modules/reporting/reports/metrics";
import { cutOf, CUTS, details } from "./details";
import type { Cell, ReportProps, ReportState, ReportTableData } from "./report-view";
import { reportState } from "./report-view";
import { logFailure } from "../../../../lib/log";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const REPORT_IDS = Object.keys(REPORTS) as ReportId[];
// The page roles come from the nav row of the report's href (one source; no new authority).
export function readersOf(report: ReportId): readonly Role[] {
  const page = NAV.flatMap((g) => g.pages).find((p) => p.href === REPORTS[report].href);
  return page?.roles ?? [];
}
export const TENANT_WIDE: readonly Role[] = ["owner", "admin_pusat", "finance", "auditor", "marketing", "central_cs", "purchasing"];
// Unduh (CSV, DEC-138 (7)): Owner and Finance only, and only on a report page the role can open (export.ts checks both server-side).
export const EXPORTERS: readonly Role[] = ["owner", "finance"];
export const exportPath = (report: ReportId) => `/laporan/unduh/${report}`;

export type Query = { periode?: string; dari?: string; sampai?: string; cabang?: string; urut?: string; menurut?: string; hal?: string; lembar?: string }; // lembar=<table>.<page>: the page of one table under the main one
export type Filters = { from: string; to: string; branch: string | null; preset: "bulan-ini" | "bulan-lalu" | "rentang" };
export type Page = { kind: "not-found" } | { kind: "ok"; props: ReportProps; state: ReportState };

const ROWS = 25; // of a table on one page; the rows are all here, so an order chosen in a head counts for every page
const today = (now: Date) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const lastDay = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const prevMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
// ?periode=bulan-lalu → last calendar month; ?dari/?sampai (calendar days, ordered, ≤ 366 days) → that range; else this month to today.
// A malformed ?cabang is ignored (all the role may see); a well-formed one is asked of the readers, which answer not-found when it is not
// the caller's.
export function filters(q: Query, now: Date = new Date()): Filters {
  const t = today(now), ym = t.slice(0, 7);
  const branch = q.cabang && UUID.test(q.cabang) ? q.cabang : null;
  if (q.periode === "bulan-lalu") { const p = prevMonth(ym); return { from: `${p}-01`, to: lastDay(p), branch, preset: "bulan-lalu" }; }
  if (q.dari && q.sampai && isCalendarDate(q.dari) && isCalendarDate(q.sampai) && q.sampai >= q.dari && (Date.parse(q.sampai) - Date.parse(q.dari)) / 86_400_000 <= 366) {
    return { from: q.dari, to: q.sampai, branch, preset: "rentang" };
  }
  return { from: `${ym}-01`, to: t, branch, preset: "bulan-ini" };
}
const fmt = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const periodLabel = (f: Pick<Filters, "from" | "to">) => (f.from === f.to ? fmt(f.from) : `${fmt(f.from)} – ${fmt(f.to)}`);
const href = (path: string, p: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
  return s.size ? `${path}?${s}` : path;
};

// F1-02 (FIX-SAFE part): the breakdowns the KPI answers already carry — dashboard_kpi's by_branch / by_dim, which the tile mapping drops.
// Read again here through the same reader (same role and branch scope), only for a KPI the role could read above (a refused KPI has no
// breakdown); a failure is the page's error state like any reader. Penjualan: per branch (K1, K2, K3) and K1 per payment method; Stok:
// K18 per branch. Branch names come from the tenant's branch list; "-" (no branch) is labelled, never dropped.
// lazy: three extra dashboard_kpi reads on Penjualan, one on Stok; upgrade path: let loadReport (src/modules/reporting/reports/live.ts) keep
// by_branch / by_dim of the answers it already has.
const rpOf = (n: unknown) => (typeof n === "number" && Number.isSafeInteger(n) ? money(n) : typeof n === "string" && /^-?\d+$/.test(n) ? money(Number(n)) : money(0));
const cnt = (n: unknown) => count(Number(n ?? 0) || 0); // a metric, not text: sortable() orders it by the number
const METHOD: Record<string, string> = { cash: "Tunai", transfer: "Transfer Bank", qris: "QRIS Online", qris_manual: "QRIS", edc: "EDC", paylater: "Paylater", voucher: "Voucher Platform", va: "Virtual Account", payment_link: "Tautan bayar",
  petty_cash: "Kas kecil", bank: "Bank", cash_refund: "Refund uang", dp_refund: "Refund DP booking" };
async function breakdowns(db: pg.ClientBase, report: ReportId, kpis: { id: string; metric: Metric }[], w: { from: string; to: string; branchId: string | null },
  names: ReadonlyMap<string, string>, menurut?: string): Promise<ReportTableData[]> {
  const readable = (id: string) => kpis.some((k) => k.id === id && !(k.metric.kind === "unavailable" && k.metric.reason === "forbidden"));
  const read = (k: "k1" | "k2" | "k3" | "k18") => (readable(k.toUpperCase()) ? kpi(db, { kpi: k, from: w.from, to: w.to, branchId: w.branchId }) : Promise.resolve(null));
  const kpiValue = (id: string): Cell => kpis.find((k) => k.id === id)?.metric ?? "-"; // the tile's own value, never a second sum
  const branch = (id: string) => (id === "-" ? "Tanpa cabang" : names.get(id) ?? "Cabang");
  const sum = (d: Record<string, number> | undefined) => Object.values(d ?? {}).reduce((s, x) => s + Number(x), 0);
  if (report === "penjualan") {
    const [k1, k2, k3] = [await read("k1"), await read("k2"), await read("k3")];
    const ids = [...new Set([k1, k2, k3].flatMap((x) => Object.keys(x?.by_branch ?? {})))].sort((a, b) => branch(a).localeCompare(branch(b), "id"));
    const out: ReportTableData[] = [];
    if (ids.length > 0) {
      out.push({ caption: "Per cabang", columns: [{ id: "cabang", label: "Cabang" }, { id: "k3", label: "Penjualan", numeric: true },
        { id: "k1", label: "Uang masuk", numeric: true }, { id: "k2", label: "Layanan selesai", numeric: true }],
      rows: ids.map((id) => ({ cabang: branch(id), k3: k3 ? rpOf(sum(k3.by_branch[id])) : "-", k1: k1 ? rpOf(sum(k1.by_branch[id])) : "-", k2: k2 ? rpOf(sum(k2.by_branch[id])) : "-" })),
      total: { k3: k3 ? kpiValue("K3") : "-", k1: k1 ? kpiValue("K1") : "-", k2: k2 ? kpiValue("K2") : "-" } });
    }
    const methods = Object.entries(k1?.by_dim ?? {}).filter(([, a]) => Number(a) !== 0).sort((a, b) => Number(b[1]) - Number(a[1])); // the largest first, so refunds (negative) stand last
    if (methods.length > 0) {
      out.push({ caption: "Uang masuk per metode", columns: [{ id: "metode", label: "Metode" }, { id: "nilai", label: "Nilai", numeric: true }],
        rows: methods.map(([m, a]) => ({ metode: METHOD[m] ?? m, nilai: rpOf(a) })), total: { nilai: kpiValue("K1") } });
    }
    return out;
  }
  if (report === "stok") {
    const k18 = await read("k18");
    const ids = Object.keys(k18?.by_branch ?? {}).sort((a, b) => branch(a).localeCompare(branch(b), "id"));
    if (!k18 || ids.length === 0) return [];
    const variance = (k18.extra as K18Extra | null)?.by_branch ?? {};
    return [{ caption: "Per cabang", columns: [{ id: "cabang", label: "Cabang" }, { id: "below", label: "Di bawah minimum", numeric: true },
      { id: "expiring", label: "Kedaluwarsa dekat", numeric: true }, { id: "short", label: "Hitungan kurang", numeric: true }, { id: "surplus", label: "Hitungan lebih", numeric: true }],
    rows: ids.map((id) => ({ cabang: branch(id), below: cnt(k18.by_branch[id]?.below_min), expiring: cnt(k18.by_branch[id]?.expiring), short: cnt(variance[id]?.short), surplus: cnt(variance[id]?.surplus) })) }];
  }
  return details(db, report, w, branch, menurut);
}
// ?urut=<table>.<column>.<naik|turun>: one table of the report at a time, sorted here because its rows are complete (no cut, no cursor).
// Every column head is a link to its order (numbers start highest first); a value the system cannot give stays last in both directions.
const amount = (c: Cell | undefined): number | string | null => {
  if (c === undefined || c === "-") return null;
  if (typeof c === "string") return c;
  switch (c.kind) {
    case "money": return c.rupiah;
    case "count": return c.value;
    case "duration": return c.seconds;
    case "score": return c.hundredths;
    case "ratio": return c.num / c.den;
    case "unavailable": return null;
  }
};
export function sortable(t: ReportTableData, key: string, urut: string | undefined, to: (urut: string) => string): ReportTableData {
  if (t.rows.length < 2) return t;
  const [k, col, way] = (urut ?? "").split(".");
  const by = k === key && (way === "naik" || way === "turun") ? t.columns.find((c) => c.id === col) : undefined;
  const sign = way === "turun" ? -1 : 1;
  const compare = (a: number | string, b: number | string) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "id", { numeric: true }));
  const rows = !by ? t.rows : [...t.rows].sort((x, y) => {
    const a = amount(x[by.id]), b = amount(y[by.id]);
    return a === null || b === null ? Number(a === null) - Number(b === null) : sign * compare(a, b);
  });
  const columns = t.columns.map((c) => {
    const next = c === by ? (way === "turun" ? "naik" : "turun") : c.numeric ? "turun" : "naik";
    return { ...c, sort: { href: to(`${key}.${c.id}.${next}`), dir: c === by ? (way === "turun" ? "descending" as const : "ascending" as const) : undefined } };
  });
  return { ...t, columns, rows };
}
// Drill-downs under a report to the pages that list what is counted (R2 068 P1): every Laporan Stok reader (PH PU AU) passes the Stok
// page guard (stok/labels.ts READERS).
const LINKS: Partial<Record<ReportId, { label: string; href: string }[]>> = {
  pasien: [{ label: "Lihat pasien yang tidak datang lagi", href: "/laporan/pasien-hilang" }],
  stok: [{ label: "Lihat item di bawah minimum", href: "/stok/item?tampil=rendah" }, { label: "Lihat batch kedaluwarsa dekat", href: "/stok/batch" }, { label: "Lihat hitungan stok", href: "/stok/opname" }],
};

// rows: of a table on one page; the file (export.ts) asks for all of them.
export async function reportIn(db: pg.ClientBase, report: ReportId, role: Role, q: Query, now: Date = new Date(), rows = ROWS): Promise<Page> {
  const path = REPORTS[report].href;
  const f = filters(q, now);
  const cut: Record<string, string> = report === "perawatan" && cutOf(q.menurut).q ? { menurut: cutOf(q.menurut).q } : {};
  const dates: Record<string, string> = f.preset === "rentang" ? { dari: f.from, sampai: f.to } : f.preset === "bulan-lalu" ? { periode: "bulan-lalu" } : {};
  const keep = { ...dates, ...cut };
  // branch-independent props first, so a failure of ANY read below (the branch lookup included — R3 7ea04efd) still has an error page
  const base: ReportProps = { title: REPORTS[report].title, period: { label: periodLabel(f), from: f.from, to: f.to }, filter: { path, from: f.from, to: f.to, max: today(now), branchId: f.branch, keep, carry: cut }, kpis: [], clearHref: path,
    ...(report === "perawatan" && { tabs: CUTS.map((c) => ({ label: c.label, href: href(path, { ...dates, cabang: f.branch, menurut: c.q }), active: c === cutOf(q.menurut) })), tabsLabel: "Menurut" }) };
  const retryHref = href(path, { ...keep, cabang: f.branch });
  await db.query("savepoint report_page");
  try {
    const all = (await db.query<{ id: string; name: string }>(`select id, name from branches order by created_at, id`)).rows;
    // the branch menu is for tenant-wide roles; a branch role sees its own branch only (the readers bind it)
    if (TENANT_WIDE.includes(role)) base.filter.branches = all;
    const r = await loadReport(db, report, { from: f.from, to: f.to, branchId: f.branch });
    const more = [...r.tables.slice(1).map((t): ReportTableData => ({ caption: t.caption, columns: t.columns, rows: t.rows, note: t.note })), // Operasional: K29 under K23
      ...await breakdowns(db, report, r.kpis, { from: f.from, to: f.to, branchId: f.branch }, new Map(all.map((b) => [b.id, b.name])), q.menurut)];
    await db.query("release savepoint report_page");
    const sorted = (t: ReportTableData, key: string) => sortable(t, key, q.urut, (urut) => href(path, { ...keep, cabang: f.branch, urut }));
    const main = r.tables[0];
    const data: ReportTableData | undefined = main && { caption: main.caption, columns: main.columns, rows: main.rows, note: main.note };
    // K22 is the ten highest LTVs: another order of those ten would read as the lowest of the clinic
    const whole = data && main.kpi !== "K22" ? sorted(data, "utama") : data;
    const paged = (t: ReportTableData, key: string): ReportTableData => {
      const count = Math.ceil(t.rows.length / rows), [k, n] = (q.lembar ?? "").split(".");
      const current = k === key && /^\d{1,4}$/.test(n ?? "") ? Math.min(Math.max(Number(n), 1), count || 1) : 1;
      return count <= 1 ? t : { ...t, rows: t.rows.slice((current - 1) * rows, current * rows),
        pages: { total: t.rows.length, current, count, href: (n) => `${href(path, { ...keep, cabang: f.branch, urut: q.urut, hal: q.hal, lembar: `${key}.${n}` })}#${key}` } };
    };
    const pageCount = Math.ceil((whole?.rows.length ?? 0) / rows), at = Math.min(Math.max(/^\d{1,4}$/.test(q.hal ?? "") ? Number(q.hal) : 1, 1), pageCount || 1);
    const table = whole && pageCount > 1 ? { ...whole, rows: whole.rows.slice((at - 1) * rows, at * rows),
      pages: { total: whole.rows.length, current: at, count: pageCount, href: (n: number) => href(path, { ...keep, cabang: f.branch, urut: q.urut, hal: n > 1 ? String(n) : null }) } } : whole;
    const exportHref = EXPORTERS.includes(role) && readersOf(report).includes(role) ? href(exportPath(report), { ...keep, cabang: f.branch }) : undefined;
    // Commission has no branch, so a role that sees one branch would always read "cannot be computed" here: that card is left out for them.
    const kpis = TENANT_WIDE.includes(role) ? r.kpis : r.kpis.filter((k) => !(k.metric.kind === "unavailable" && k.metric.reason === "branch_unattributed"));
    const props: ReportProps = { ...base, kpis, table, more: more.map((t, i) => paged(sorted(t, `rincian${i + 1}`), `rincian${i + 1}`)), links: LINKS[report]?.filter((l) => mayOpen(role, l.href)), generatedAt: now.toISOString(), exportHref };
    const state = reportState({ allowed: !r.allForbidden, ok: true, filtered: f.branch !== null, kpis: r.kpis,
      rows: (main?.rows.length ?? 0) + more.reduce((s, t) => s + t.rows.length, 0), retryHref, object: REPORTS[report].title.toLowerCase() });
    return { kind: "ok", props, state };
  } catch (e) {
    await db.query("rollback to savepoint report_page");
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" }; // another tenant's / another branch (TEN-1)
    // a reader or decoder fault: the error state, never an empty or zero report; logged by name only
    logFailure("laporan: reader failed", e, { report });
    return { kind: "ok", props: base, state: { kind: "error", retryHref } };
  }
}
