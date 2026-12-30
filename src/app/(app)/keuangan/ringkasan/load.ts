// Ringkasan Keuangan (UX-22 ▸ Ringkasan, PR-33f; T-114): the page-data core. It reads the period through readFinanceSummary (existing granted
// readers with their own authority: dashboard_kpi k1/k4/k17, subledger_rollforward, commission / payables / shift readers) and composes the
// props of the presentational FinanceSummary. No `server-only`: data.ts gates the role first; this core is what the isolation case runs.
// Page roles: the nav row "/keuangan/ringkasan" (F O; 19:37 Finance, 19:177 Finance + owner). Pending settlement is the gateway clearing balance at the
// period end (0174: a recorded payout clears it), with a link to the payout form for finance and to the clearing card for the owner. Periods are local days ≤ 366 days.
import type pg from "pg";
import type { Role } from "../../../../auth/policy";
import { NAV } from "../../../../components/shell/nav";
import { CommandError } from "../../../../lib/command";
import { taxDue } from "../../../../modules/commission/commission";
import { reviewsDue } from "../../../../modules/compliance/compliance";
import { cashOut } from "../../../../modules/expenses/routine";
import { isCalendarDate } from "../../../../modules/accounting/ledger/ledger";
import { READERS as REKON } from "../rekon/load";
import { SETTLEMENT_FORM } from "../period";
import type { FinanceSummaryProps } from "./model";
import { HREF, readFinanceSummary, windowQuery, withLinks } from "./reader";
import { logFailure } from "../../../../lib/log";

export const PATH = "/keuangan/ringkasan";
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const READ_FAILED = "Ringkasan keuangan belum bisa dibaca. Tidak ada yang berubah.";
// The page roles are the nav row of PATH (one source; no new authority).
export function readers(): readonly Role[] {
  return NAV.flatMap((g) => g.pages).find((p) => p.href === PATH)?.roles ?? [];
}
// A page whose guard is its nav row (the Laporan pages): may this role open it?
const navAdmits = (href: string, role: Role) => NAV.flatMap((g) => g.pages).some((p) => p.href === href && p.roles.includes(role));

export type Query = { dari?: string; sampai?: string; cabang?: string };
export type Filters = { from: string; to: string; branch: string | null };
export type FinancePage = { kind: "not-found" } | { kind: "ok"; props: FinanceSummaryProps };

const today = (now: Date) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
// ?dari / ?sampai when both are calendar days, in order and ≤ 366 days apart (the readers' bound), else this month to today (Asia/Jakarta).
// A malformed ?cabang is ignored (consolidated); a well-formed one is asked of the readers, which answer not-found when it is not the caller's.
export function filters(q: Query, now: Date = new Date()): Filters {
  const t = today(now);
  const month = { from: `${t.slice(0, 8)}01`, to: t };
  const ok = !!q.dari && !!q.sampai && isCalendarDate(q.dari) && isCalendarDate(q.sampai) && q.sampai >= q.dari
    && (Date.parse(q.sampai) - Date.parse(q.dari)) / 86_400_000 <= 366;
  return { ...(ok ? { from: q.dari!, to: q.sampai! } : month), branch: q.cabang && UUID.test(q.cabang) ? q.cabang : null };
}
const LONG = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
// "1–24 Desember 2026": what both dates share stands once, so the line under the title stays one line beside the period bar.
export const periodLabel = (f: Pick<Filters, "from" | "to">) => LONG.formatRange(new Date(`${f.from}T00:00:00Z`), new Date(`${f.to}T00:00:00Z`));

// `role` (the acting role, from data.ts): adds the drill-downs to Mutasi / Laporan / Rekon for the role that may open them (F1-12).
export async function financeIn(db: pg.ClientBase, q: Query, now: Date = new Date(), role?: Role): Promise<FinancePage> {
  const f = filters(q, now);
  const retryHref = `${PATH}?${new URLSearchParams({ dari: f.from, sampai: f.to, ...(f.branch ? { cabang: f.branch } : {}) })}`;
  await db.query("savepoint ringkasan_keuangan_page");
  try {
    const branches = (await db.query<{ id: string; name: string }>(`select id, name from branches order by created_at, id`)).rows;
    const scope = { branches, branch: f.branch, from: f.from, to: f.to, action: PATH, period: periodLabel(f), today: today(now) };
    const w = { from: f.from, to: f.to, branchId: f.branch };
    const read = await readFinanceSummary(db, w);
    const settlement = role === undefined ? undefined
      : role === "finance" ? { href: SETTLEMENT_FORM, label: "Catat Setoran QRIS/EDC" } : { href: `${HREF.kewajiban}?${windowQuery(w)}#h-gateway_clearing`, label: "Lihat Uang yang Belum Cair" };
    const data = role ? withLinks(read, w, { settlement: settlement?.href, mutasi: role === "finance", sales: navAdmits("/laporan/penjualan", role), rekon: (REKON as readonly string[]).includes(role) }) : read;
    if (role) data.cues = { ...data.cues, reviews: await reviewsDue(db, now), tax: ["owner", "finance", "auditor"].includes(role) ? await taxDue(db) : null };
    if (role) data.cashOut = await cashOut(db, f.branch);
    await db.query("release savepoint ringkasan_keuangan_page");
    return { kind: "ok", props: { scope, settlement, ledgerHref: `${HREF.ledger}?${windowQuery(w)}`, closeHref: role && navAdmits("/keuangan/tutup-bulan", role) ? "/keuangan/tutup-bulan" : undefined, taxHref: role === "owner" ? "/keuangan/pajak" : undefined, state: { kind: "ready", data } } };
  } catch (e) {
    await db.query("rollback to savepoint ringkasan_keuangan_page");
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" }; // another tenant's branch (TEN-1)
    // a reader fault: the error state (never an empty or zero summary), logged by name only
    logFailure("keuangan/ringkasan: reader failed", e);
    const scope = { branches: [], branch: f.branch, from: f.from, to: f.to, action: PATH, period: periodLabel(f) };
    return { kind: "ok", props: { scope, ledgerHref: HREF.ledger, state: { kind: "error", message: READ_FAILED, retryHref } } };
  }
}
