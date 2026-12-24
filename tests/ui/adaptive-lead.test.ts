// The homes of the manager, finance, marketing, Admin Pusat, purchasing and audit follow the page's own width (ADAPTIVE.md 4.1): every row is
// full on every step, whatever block is missing, and the loading page has the shape of the page. Markup only; positions are proved in a browser.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LOADING as FINANCE_LOADING } from "../../src/app/(app)/keuangan/ringkasan/cells";
import type { Amount, FinanceSummaryData, FinanceSummaryProps, RollLedger } from "../../src/app/(app)/keuangan/ringkasan/model";
import { FinanceSummary } from "../../src/app/(app)/keuangan/ringkasan/view";
import type { AdminHomeData, Pending } from "../../src/app/(app)/ringkasan/admin-pusat/model";
import { AdminHome } from "../../src/app/(app)/ringkasan/admin-pusat/view";
import { LOADING as BRANCH_LOADING } from "../../src/app/(app)/ringkasan/cabang/cells";
import type { BranchSummary } from "../../src/app/(app)/ringkasan/cabang/model";
import type { BranchToday } from "../../src/app/(app)/ringkasan/cabang/today";
import { BranchSummaryView } from "../../src/app/(app)/ringkasan/cabang/view";
import { LeagueLoading } from "../../src/app/(app)/ringkasan/owner/view";
import type { AuditInternalData } from "../../src/app/(app)/audit/internal/data";
import { AuditLists } from "../../src/app/(app)/ringkasan/peran/audit-lists";
import { MARKETING_LOADING } from "../../src/app/(app)/ringkasan/peran/marketing-cells";
import { RoleHomeView } from "../../src/app/(app)/ringkasan/peran/role-home-view";
import { DashboardSkeleton, type SkeletonCell } from "../../src/components/dashboard/skeleton";
import type { RoleHome } from "../../src/modules/reporting/dashboards/dashboards";
import { rowsOf, spansOf } from "./support/grid";

const html = renderToStaticMarkup;
const full = (out: string) => {
  const spans = spansOf(out);
  expect(spans.length).toBeGreaterThan(0);
  for (const i of [0, 1, 2, 3, 4]) expect(rowsOf(spans, i).every((r) => r === 12), `t${i + 2}: ${rowsOf(spans, i)}`).toBe(true);
  return spans;
};
const loading = (cells: readonly SkeletonCell[]) => spansOf(html(h(DashboardSkeleton, { title: "T", cells })));

describe("Ringkasan Cabang", () => {
  const n = (value: number) => ({ kind: "count", value }) as const;
  const staff = Array.from({ length: 7 }, (_, i) => ({ staffId: `s${i}`, name: `Staf ${i}`, role: i === 6 ? "bc" : "nurse", completions: n(i), k19: i === 6 ? { kind: "k19", closing: 1, target: 2 } : null }));
  const summary = (chart: boolean) => ({
    branch: { id: "b", name: "Cabang A" }, today: "2026-12-24", tomorrow: "2026-12-25", chase: [], todayTiles: [{ key: "visits", label: "Kunjungan", metric: n(1), href: "/a" }],
    tomorrowTiles: [], stockTiles: [], hours: { kind: "rows", rows: chart ? [{ hour: 9, booked: 1, arrived: 0 }] : [] }, gaps: { kind: "rows", rows: [] }, below: { kind: "rows", rows: [] },
    staff: { kind: "rows", rows: staff },
  }) as unknown as BranchSummary;
  const listed = { n: 0, href: "/a" };
  const now = { today: "2026-12-24", staff: { present: [], absent: [], href: "/a" }, cash: { open: [], waiting: listed, recount: listed, last: null, href: "/a" } } as unknown as BranchToday;
  const page = (chart: boolean, withNow: boolean) => html(h(BranchSummaryView, { state: { kind: "ok", filter: "semua", summary: summary(chart), now: withNow ? now : undefined } }));

  it("fills every row, with and without a chart and the staff and cash block", () => {
    expect(full(page(true, true))).toEqual([[12, 6, 6, 5, 5], [6, 6, 6, 4, 4], [6, 12, 12, 3, 3], [12, 4, 4, 4, 4], [12, 8, 8, 8, 8]]);
    expect(full(page(false, true))).toEqual([[12, 12, 12, 12, 12], [6, 6, 6, 4, 4], [6, 6, 6, 4, 4], [12, 4, 4, 4, 4], [12, 8, 8, 12, 12]]);
    expect(full(page(true, false))).toHaveLength(4);
    expect(full(page(false, false))).toHaveLength(4);
    expect(loading(BRANCH_LOADING)).toEqual(spansOf(page(true, true)));
  });
  it("Staf bulan ini shows five people at once, who has a target first, and opens the rest in place", () => {
    const [shown, more] = page(true, true).split('<section id="staf"')[1].split("<details");
    const rows = (x: string) => [...new Set([...x.matchAll(/data-row="([^"]+)"/g)].map((m) => m[1]))];
    expect(rows(shown)).toEqual(["s6", "s0", "s1", "s2", "s3"]);
    expect(rows(more)).toEqual(["s4", "s5"]);
    expect(more).toContain("Tampilkan 2 lainnya");
  });
});

describe("Ringkasan Keuangan", () => {
  const v = (rp: number): Amount => ({ state: "value", rp });
  const no: Amount = { state: "unavailable", reason: "belum ada" };
  const LEDGERS: RollLedger[] = ["package_liability", "patient_balance", "paid_not_delivered", "booking_dp", "receivables", "commission_payable"];
  const page = (aged: boolean, batches: boolean) => {
    const a = aged ? v(1) : no;
    const data: FinanceSummaryData = {
      k1: { methods: [], refundsCash: v(0) }, gatewayPending: { amount: v(0), count: 0 }, k2: { amount: v(1) }, k3: { amount: v(1) }, k4: { aging: { d0_30: a, d31_60: a, d61_90: a, d90: a }, href: "/a" },
      k5: { packageExpiry30: v(0), href: "/a" }, k6: { amount: v(0), href: "/a" }, rolls: LEDGERS.map((ledger) => ({ ledger, opening: v(0), movements: [], closing: v(0), href: "/a" })),
      refundsWriteOffs: { refunds: v(0), writeOffs: v(0), href: "/a" }, commission: { owed: v(0), batches: [], batchesUnavailable: batches ? undefined : "per klinik", href: "/a" },
      payables: { due7: v(0), overdue: v(0), href: "/a" }, cues: { openShifts: 0, shiftVariance: 0, reconDiffs: 0, shiftHref: "/a" },
    };
    const props: FinanceSummaryProps = { scope: { branches: [], branch: null, from: "2026-12-01", to: "2026-12-24", action: "/a", period: "1–24 Desember 2026" }, ledgerHref: "/a", state: { kind: "ready", data } };
    return html(h(FinanceSummary, props));
  };
  it("fills every row, with and without the receivables by age and the commission batches", () => {
    expect(full(page(true, true))).toEqual([[6, 4, 4, 3, 3], [6, 4, 4, 3, 3], [12, 4, 4, 3, 3], [12, 12, 12, 3, 3]]);
    expect(full(page(false, true))).toEqual([[6, 6, 6, 4, 4], [6, 6, 6, 4, 4], [12, 12, 12, 4, 4]]);
    expect(full(page(true, false))).toHaveLength(4);
    expect(loading(FINANCE_LOADING)).toEqual(spansOf(page(true, true)));
  });
});

describe("Ringkasan Marketing, Pembelian and Audit", () => {
  const marketing = { home: "marketing", branch_id: null, today: "2026-12-24", month_from: "2026-12-01", window: { from: "2026-12-01", to: "2026-12-24" }, leads_by_stage: {}, dormant_patients: 0,
    k13: { lead: 0, by_source: {} }, k14: { leads: 0 }, promo_this_month: [], surveys_this_month: { count: 0, average: null, low: 0 } } as unknown as RoleHome;
  it("Marketing: the two figures move from the last row to a last column, one above the other", () => {
    const out = html(h(RoleHomeView, { data: marketing }));
    expect(full(out)).toEqual([[12, 6, 6, 5, 5], [12, 6, 6, 5, 5], [12, 12, 12, 2, 2]]);
    expect(out).toContain("@t5/page:[&amp;&gt;div]:grid-cols-1");
    expect(loading(MARKETING_LOADING)).toEqual(spansOf(out));
  });
  it("a home of figures only fills the frame, and so does its loading page", () => {
    const buy = html(h(RoleHomeView, { data: { home: "pembelian", today: "2026-12-24", below_min_by_branch: {}, po_open: 0, payables_due: { outstanding: 0, count: 0 } } as unknown as RoleHome }));
    const skeleton = html(h(DashboardSkeleton, { title: "T", kpis: 3, cells: [] }));
    for (const out of [buy, skeleton]) expect(out).toMatch(/role="group"[^>]*class="(?![^"]*max-w-\[)[^"]*"/);
    expect(spansOf(skeleton)).toEqual([]);
  });
});

describe("Ringkasan Admin Pusat", () => {
  const pending = (k: string, count: number): Pending[] => Array.from({ length: count }, (_, i) => ({ key: `${k}${i}`, title: `${k} ${i}`, subtitle: "Menunggu", href: "/a" }));
  const page = (branches: number, config: number, owner: number) => {
    const data: AdminHomeData = { branches: Array.from({ length: branches }, (_, i) => ({ id: `b${i}`, name: `Cabang ${i}`, code: "A", timezone: "Asia/Jakarta", published: true, issues: [], href: "/a" })), pendingConfig: pending("k", config), waitingOwner: pending("o", owner) };
    return html(h(AdminHome, { state: { kind: "ready", data } }));
  };
  it("the branches take the row, and give a column to the lists that have rows", () => {
    expect(full(page(2, 0, 0))).toEqual([[12, 12, 12, 4, 4], [12, 12, 12, 8, 8]]); // nothing pending: the figures stand at their left
    expect(full(page(3, 1, 1))).toEqual([[12, 12, 12, 8, 8], [12, 12, 12, 4, 4]]);
    expect(full(page(5, 0, 1))).toHaveLength(2);
  });
  it("a long pending list shows five and opens the rest in place", () => {
    const [shown, more] = page(2, 8, 0).split('id="konfigurasi"')[1].split("<details");
    expect(shown.match(/<li /g)).toHaveLength(5);
    expect(more).toContain("Tampilkan 3 lainnya");
  });
});

it("the loading page of Perbandingan Cabang draws branch cards, no figures, and its sort links cannot be reached", () => {
  const out = html(h(LeagueLoading));
  expect(out).not.toContain('aria-label="Memuat angka"');
  expect(out).toMatch(/aria-hidden="true" class="invisible/);
  expect(out).toContain('aria-label="Memuat Cabang"');
});

describe("Ringkasan Audit: the rows behind the figures", () => {
  const branch = { branchId: "b", branchName: "Kemang" };
  const at = "2026-12-20T03:00:00Z";
  const discount = (id: string, over: object) => ({ line_id: id, invoice_id: id, invoice_number: `INV-${id}`, invoice_state: "issued", issued_at: at, branch: { id: "b", name: "Kemang" }, discount: 1000, requested: null, ...over });
  const data = {
    manualDiscounts: [discount("a", {}), discount("b", { discount: 0, requested: 9000 }), discount("c", { invoice_state: "void" })],
    voids: [{ id: "v", number: "INV-V", voidedAt: at, total: 5000, ...branch }],
    cashVariances: [{ id: "k", shiftId: "s", seq: 1, difference: -2000, countedAt: at, ...branch }, { id: "k2", shiftId: "s2", seq: 1, difference: -9000, replaced: true, countedAt: at, ...branch }],
    stockVariances: [{ countId: "h", itemName: "Serum", batchNo: "B1", unit: "botol", difference: 2, countedAt: at, ...branch }],
    writeOffs: [{ id: "w", amount: 7000, ownerSelf: true, createdAt: at, ...branch }],
  } as unknown as AuditInternalData;
  it("shows what the figures count: a refused discount and one on a cancelled bill stay out", () => {
    const out = html(h(AuditLists, { d: data }));
    expect(out).toContain("Diskon manual (1)");
    expect(out).not.toMatch(/INV-[bc]/);
    expect(out).toContain("Hitungan kas berselisih (1)"); // the count that was done again is not in the figure either
    expect(out).toContain('href="/kasir/tutup/s"');
    expect(full(out).map((s) => s[4])).toEqual([4, 4, 4, 6, 6]);
  });
  it("draws nothing for a month without anything to check", () => {
    expect(html(h(AuditLists, { d: { manualDiscounts: [], voids: [], cashVariances: [], stockVariances: [], writeOffs: [] } as unknown as AuditInternalData }))).toBe("");
  });
});
