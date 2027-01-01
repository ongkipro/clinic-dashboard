// Ringkasan Cabang view model (UX-21, PR-33b, 19:34; T-110 presentational slice). Pure: no database, no Next.js server API.
// The manager sees one branch: the active one (scopeFor); a `?cabang=` request is never honoured. The T-107 reader is not
// wired yet: it is expected to return BranchSummaryInput (jsonb, snake_case) for that branch, and projectSummary keeps only
// the allowlisted keys below, so a reader that returned more (patient names, phones, diagnosis, notes) renders none of it
// (PR-33, SEC-2). A value the reader cannot give stays "unavailable" and is never shown as 0 or Rp0.
import { type Role, ROLES } from "../../../../auth/policy";
import type { Listed } from "../part";
import type { BranchToday } from "./today";

export const ROUTE = "/ringkasan/cabang";
export const VIEWERS: readonly Role[] = ["manager"];

export const isRole = (r: unknown): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// ---- metrics -------------------------------------------------------------------------------------------------------------
export type Unavailable = "reader_pending" | "no_roster" | "no_target" | "invalid";
export type Metric = { kind: "count"; value: number } | { kind: "money"; rupiah: number } | { kind: "unavailable"; reason: Unavailable };
const pending: Metric = { kind: "unavailable", reason: "reader_pending" };
const invalid: Metric = { kind: "unavailable", reason: "invalid" };

// jsonb numbers arrive as numbers; a bigint sum may arrive as a digit string. null / absent = the reader cannot give it yet.
function int(v: unknown): number | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  const n = typeof v === "string" && /^-?\d{1,16}$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) ? n : NaN;
}
export function count(v: unknown): Metric {
  const n = int(v);
  if (n === undefined || n === null) return pending;
  return Number.isNaN(n) || n < 0 ? invalid : { kind: "count", value: n };
}
// Integer rupiah only (no float, AGENTS.md); may be negative.
export function money(v: unknown): Metric {
  const n = int(v);
  if (n === undefined || n === null) return pending;
  return Number.isNaN(n) ? invalid : { kind: "money", rupiah: n };
}
const qty = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() !== "" && v.length <= max ? v : null);

export const UNAVAILABLE_COPY: Record<Unavailable, string> = {
  reader_pending: "Belum tersedia",
  no_roster: "Tidak ada jadwal",
  no_target: "Target belum diatur",
  invalid: "Data belum bisa dibaca",
};
const nf = new Intl.NumberFormat("id-ID");
const qf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });
export const rupiah = (n: number) => `${n < 0 ? "−" : ""}Rp${nf.format(Math.abs(n))}`;
export function show(m: Metric): string {
  if (m.kind === "count") return nf.format(m.value);
  if (m.kind === "money") return rupiah(m.rupiah);
  return UNAVAILABLE_COPY[m.reason];
}
export const quantity = (n: number) => qf.format(n);

// ---- scope (PR-33b: one branch, the manager's active branch) -------------------------------------------------------------
export type Branch = { id: string; name: string };
export type Viewer = { role: Role; activeBranchId: string | null; branches: readonly Branch[] };
export type Scope = { kind: "ok"; branch: Branch } | { kind: "permission" } | { kind: "no-branch" };
export function scopeFor(v: Viewer): Scope {
  if (!VIEWERS.includes(v.role)) return { kind: "permission" };
  const branch = v.activeBranchId ? v.branches.find((b) => b.id === v.activeBranchId) : undefined;
  return branch ? { kind: "ok", branch } : { kind: "no-branch" };
}

// ---- drill-down targets (existing routes a manager may open) ------------------------------------------------------------
const addDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
export function drill(today: string) {
  const tomorrow = addDay(today);
  return {
    today: "/hari-ini",
    unpaid: "/hari-ini?tampilan=belum-bayar",
    waiting: "/hari-ini?tampilan=menunggu",
    oldVisits: "/hari-ini?tampilan=menunggu#hari-sebelumnya",
    queue: "/antrean",
    noShows: `/jadwal?tampilan=hari&tanggal=${today}`,
    approvals: "/persetujuan",
    complaints: "/keluhan?tab=layanan", // the kind a manager handles
    tomorrow: `/jadwal?tampilan=hari&tanggal=${tomorrow}`,
    leave: "/jadwal-staf",
    item: (id: string) => `/stok/item/${id}`,
    reorder: "/pembelian/po",
    reorderLow: "/pembelian/po/baru?dari=menipis", // N09: a new PO filled from the items below their minimum
    expiring: "/stok/batch",
    variance: "/stok/opname",
    staff: "/staf/target" as string | undefined, // HYG-AUDIT-49: /staf/target exists (DEC-100; menu O M)
  };
}

// ---- summary --------------------------------------------------------------------------------------------------------------
export type Tile = { key: string; label: string; metric: Metric; href: string };
export type Rows<T> = { kind: "rows"; rows: T[] } | { kind: "unavailable"; reason: Unavailable };
export type HourRow = { hour: number; booked: number; arrived: number };
export type GapRow = { staffId: string; name: string; bookedMin: number; rosteredMin: number };
export type StockRow = { itemId: string; name: string; onHand: number; minQty: number; unit: string };
export type K19 = { kind: "target"; closing: number; target: number } | { kind: "unavailable"; reason: Unavailable } | null; // null: not a BC
export type StaffRow = { staffId: string; name: string; role: Role; completions: Metric; k19: K19 };
export type BranchSummary = {
  branch: Branch;
  today: string;
  tomorrow: string;
  waitMinutes: number | null; // SET-38 (default 20); null = not given
  chase: Tile[]; // Perlu Ditangani: a zero is hidden, an unavailable value stays visible
  todayTiles: Tile[];
  hours: Rows<HourRow>;
  tomorrowTiles: Tile[];
  gaps: Rows<GapRow>;
  stockTiles: Tile[];
  below: Rows<StockRow>;
  staff: Rows<StaffRow>;
};

function rows<T>(v: unknown, row: (r: Record<string, unknown>) => T | null): Rows<T> {
  if (v === undefined || v === null) return { kind: "unavailable", reason: "reader_pending" };
  if (!Array.isArray(v)) return { kind: "unavailable", reason: "invalid" };
  const out: T[] = [];
  for (const r of v) {
    const t = r && typeof r === "object" ? row(r as Record<string, unknown>) : null;
    if (t === null) return { kind: "unavailable", reason: "invalid" }; // one bad row: the list is not trusted
    out.push(t);
  }
  return { kind: "rows", rows: out };
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const nonNeg = (v: unknown) => { const m = count(v); return m.kind === "count" ? m.value : null; };

// A BC has one target for the whole clinic, so it is held against the closing value of every branch, as on Target & Scorecard. The value of one
// branch against that target made a BC of two branches look far behind.
export const targetProgress = (r: { closing_value_actual: number | string; target: { closing_value_target: number | string } | null }) =>
  r.target ? { closing_rupiah: r.closing_value_actual, target_rupiah: r.target.closing_value_target } : { closing_rupiah: 0, target_rupiah: 0 };

function k19(v: unknown, role: Role): K19 {
  if (role !== "bc") return null;
  if (v === undefined || v === null) return { kind: "unavailable", reason: "reader_pending" };
  const o = obj(v);
  const closing = money(o.closing_rupiah), target = money(o.target_rupiah);
  if (closing.kind !== "money" || target.kind !== "money") return { kind: "unavailable", reason: closing.kind === "unavailable" && closing.reason === "reader_pending" ? "reader_pending" : "invalid" };
  if (target.rupiah <= 0) return { kind: "unavailable", reason: "no_target" };
  return { kind: "target", closing: closing.rupiah, target: target.rupiah };
}

export type Projection = { kind: "ok"; summary: BranchSummary } | { kind: "mismatch" } | { kind: "invalid" };

// A count of readBranchToday with the page that lists exactly those rows. A part it leaves out (complaints while clinical data may not be read) has no tile.
const listed = (key: string, label: string, l: Listed | undefined): Tile[] => (l ? [{ key, label, metric: count(l.n), href: l.href }] : []);

// Allowlist projection of the reader payload. Keys not named here are dropped; the branch must be the scoped one. `now` is typed and
// allow-listed by its own reader: it only adds its counts to the strip.
export function projectSummary(raw: unknown, branch: Branch, now?: BranchToday): Projection {
  const p = obj(raw);
  if (p.branch_id !== branch.id) return { kind: "mismatch" };
  const today = typeof p.today === "string" && DATE.test(p.today) && !Number.isNaN(Date.parse(p.today)) ? p.today : null;
  if (!today) return { kind: "invalid" };
  const d = drill(today);
  const c = obj(p.chase), t = obj(p.today_counts), tm = obj(p.tomorrow), s = obj(p.stock);
  const wait = nonNeg(p.wait_minutes);
  return {
    kind: "ok",
    summary: {
      branch,
      today,
      tomorrow: addDay(today),
      waitMinutes: wait,
      chase: [ // each label is read after its count in the strip: "3 tagihan belum dibayar"
        ...listed("unpaid_bills", "tagihan belum dibayar (semua hari)", now?.openBills),
        ...listed("unpaid_additions", "tindakan tambahan belum ditagih", now?.unbilledAdditions),
        ...listed("receivables_due", "piutang pasien belum lunas", now?.openReceivables), // a receivable has no due date
        { key: "no_shows", label: "tidak datang, perlu dijadwalkan ulang", metric: count(c.no_shows_to_rebook), href: d.noShows },
        { key: "waiting_long", label: wait === null ? "pasien menunggu terlalu lama" : `pasien menunggu lebih dari ${wait} menit`, metric: count(c.waiting_long), href: d.waiting },
        { key: "old_visits", label: "kunjungan dari hari sebelumnya belum ditutup", metric: count(c.old_visits), href: d.oldVisits },
        { key: "approvals", label: "menunggu persetujuan", metric: count(c.approvals), href: d.approvals },
        ...listed("affected", "janji terdampak, petugas atau ruangnya berhalangan", now?.outages?.affected),
        ...listed("staff_missing", "staf belum datang", now?.attendance?.missing),
        ...listed("staff_absent", "staf tidak hadir hari ini", now?.attendance?.absent),
        ...listed("staff_forgot", "Pulang belum tercatat (7 hari)", now?.attendance?.forgot),
        ...(now?.leftWork ?? []).map((x) => ({ key: `left_work:${x.href}`, label: `pekerjaan staf yang berhenti (${x.name}) belum dibagi`, metric: count(x.n), href: x.href })),
        ...listed("transfer_differences", "selisih kiriman stok belum diputuskan", now?.transferDifferences),
        ...listed("leave_requests", "pengajuan cuti dan izin belum dijawab", now?.requests?.leave),
        ...listed("late_leads", "lead lewat batas balas", now?.requests?.lateLeads),
        ...listed("waiting_chats", "chat pasien menunggu balasan", now?.requests?.chats),
        ...listed("low_scores", "skor kunjungan rendah belum ditindaklanjuti", now?.requests?.lowScores),
        ...listed("complaints_overdue", "keluhan lewat target", now?.overdueComplaints),
        { key: "complaints", label: "keluhan terbuka", metric: count(c.complaints), href: d.complaints },
        ...listed("unconfirmed", "janji belum dikonfirmasi (7 hari)", now?.unconfirmed),
      ],
      todayTiles: [
        // every visit checked in today (booked AND walk-in) first; the arrival tile counts booked appointments only and says so
        { key: "visits", label: "Kunjungan hari ini", metric: count(t.visits), href: d.today },
        { key: "appointments", label: "Janji hari ini", metric: count(t.appointments), href: d.today },
        { key: "arrived", label: "Janji sudah datang", metric: count(t.arrived), href: d.queue },
        { key: "in_treatment", label: "Dalam tindakan", metric: count(t.in_treatment), href: d.today },
        { key: "waiting_payment", label: "Menunggu pembayaran", metric: count(t.waiting_payment), href: d.unpaid },
        { key: "no_shows", label: "Tidak datang", metric: count(t.no_shows), href: d.noShows },
      ],
      hours: rows(p.hours, (r) => {
        const hour = nonNeg(r.hour), booked = nonNeg(r.booked), arrived = nonNeg(r.arrived);
        return hour !== null && hour <= 23 && booked !== null && arrived !== null ? { hour, booked, arrived } : null;
      }),
      tomorrowTiles: [
        { key: "appointments", label: "Janji besok", metric: count(tm.appointments), href: d.tomorrow },
      ],
      gaps: rows(tm.gaps, (r) => {
        const name = text(r.name, 120), b = nonNeg(r.booked_minutes), ro = nonNeg(r.rostered_minutes);
        return typeof r.staff_id === "string" && UUID.test(r.staff_id) && name && b !== null && ro !== null
          ? { staffId: r.staff_id, name, bookedMin: b, rosteredMin: ro } : null;
      }),
      stockTiles: [
        { key: "expiring", label: "Batch dekat kedaluwarsa", metric: count(s.expiring_30d), href: d.expiring },
        { key: "variance", label: "Selisih hitung stok", metric: count(s.count_variance), href: d.variance },
        { key: "pending_po", label: "PO belum diterima", metric: count(s.pending_po), href: d.reorder },
      ],
      below: rows(s.below_min, (r) => {
        const name = text(r.name, 120), unit = text(r.unit, 20), onHand = qty(r.on_hand), minQty = qty(r.min_qty);
        return typeof r.item_id === "string" && UUID.test(r.item_id) && name && unit && onHand !== null && minQty !== null
          ? { itemId: r.item_id, name, onHand, minQty, unit } : null;
      }),
      staff: rows(p.staff, (r) => {
        const name = text(r.name, 120);
        if (typeof r.staff_id !== "string" || !UUID.test(r.staff_id) || !name || !isRole(r.role)) return null;
        return { staffId: r.staff_id, name, role: r.role, completions: count(r.completions), k19: k19(r.k19, r.role) };
      }),
    },
  };
}

// K15 for one performer tomorrow: share of rostered minutes booked, and the open minutes.
export function utilization(g: GapRow): { kind: "ok"; percent: number; openMin: number } | { kind: "unavailable"; reason: Unavailable } {
  if (g.rosteredMin === 0) return { kind: "unavailable", reason: "no_roster" };
  return { kind: "ok", percent: Math.round((g.bookedMin * 100) / g.rosteredMin), openMin: Math.max(0, g.rosteredMin - g.bookedMin) };
}

// ---- page state ----------------------------------------------------------------------------------------------------------
// Perlu Ditangani hides a zero (UX-20 contract, same component) and a source that has no reader yet (reader_pending: "Belum tersedia" read
// as "nothing to do" and filled the first screen, R4 143 P1); a value a live reader could not give (invalid) stays visible.
// First a person who waits or a time that runs out today, then money and decisions; what is not here keeps the order of `chase`.
const FIRST = ["waiting_long", "affected", "waiting_chats", "late_leads", "complaints_overdue", "low_scores", "staff_missing", "approvals", "transfer_differences", "leave_requests"];
const place = (key: string) => (FIRST.includes(key) ? FIRST.indexOf(key) : FIRST.length);
export const visibleChase = (s: BranchSummary) => s.chase.filter((c) => (c.metric.kind === "count" ? c.metric.value > 0 : c.metric.kind === "money" || c.metric.reason !== "reader_pending"))
  .sort((a, b) => place(a.key) - place(b.key));

function isEmpty(s: BranchSummary, now?: BranchToday): boolean {
  if (now?.rosterEnds) return false; // nobody on duty because the roster ran out: say that, not "no activity"
  if (now && (now.staff.present.length + now.staff.absent.length + now.cash.open.length + now.cash.waiting.n + now.cash.recount.n > 0 || now.cash.last)) return false;
  const metrics = [...s.chase, ...s.todayTiles, ...s.tomorrowTiles, ...s.stockTiles].map((x) => x.metric);
  const lists = [s.hours, s.gaps, s.below, s.staff];
  return metrics.every((m) => m.kind === "count" && m.value === 0) && lists.every((l) => l.kind === "rows" && l.rows.length === 0);
}

export type ViewState =
  | { kind: "loading" }
  | { kind: "permission" }
  | { kind: "no-branch" }
  | { kind: "error" }
  | { kind: "empty"; summary: BranchSummary }
  | { kind: "ok"; summary: BranchSummary; now?: BranchToday };

export function resolveView(i: { viewer: Viewer; read: { ok: true; raw: unknown; now?: BranchToday } | { ok: false } }): ViewState {
  const scope = scopeFor(i.viewer);
  if (scope.kind !== "ok") return { kind: scope.kind };
  if (!i.read.ok) return { kind: "error" };
  const now = i.read.now;
  const p = projectSummary(i.read.raw, scope.branch, now);
  if (p.kind === "mismatch") return { kind: "permission" }; // another branch's figures are never shown
  if (p.kind === "invalid") return { kind: "error" };
  if (isEmpty(p.summary, now)) return { kind: "empty", summary: p.summary };
  return { kind: "ok", summary: p.summary, now };
}
