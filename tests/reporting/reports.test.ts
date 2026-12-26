// T-116 (PR-95, UX-38, UX-59) slice 1 — no database. Synthetic facts (one tenant, branches A and B, period 2026-10, Asia/Jakarta
// local days); every expected value below is worked by hand from the Appendix A text, never produced by the calculator under test.
// Proves: the dictionary has K1–K27 and each entry's `spec` equals the 02-PRD.md Appendix A row; K20–K27 equal their fixtures;
// unavailable is never 0 / Rp0; Scenario PR-95 (Laporan Pasien → definition of churn → the dictionary entry); the views render every
// state without patient names or clinical text. The SQL readers (next slice) must return these numbers on the same facts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
// The report page gate (laporan/_components/data.ts) reads the request context; here it is a controllable stand-in (as other route tests do).
const gate = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
// redirect() / notFound() throw Next's control-flow errors in a request; here they throw a plain, recognisable error (as tests/context/stale-context.test.ts stands redirect in).
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  usePathname: () => "/laporan",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => gate.rc, appPool: async () => gate.pool }));
import { KamusKpiView, parseReport } from "../../src/app/(app)/laporan/kamus-kpi/view";
import { type ReportKpi, type ReportProps, ReportView, reportState } from "../../src/app/(app)/laporan/_components/report-view";
import {
  addMonths, type DispensingFact, type ExamFact, type Invoice, k20, k21, k22, k23, k24, k25, k26, k27, k28, k29, type PaymentFact,
  type PromoUsageFact, type RequestFact, type SaleReduction, type SurveyFact, type VisitFact,
} from "../../src/modules/reporting/reports/calculators";
import { anchor, BY_ID, DICTIONARY, definitionHref, REPORTS, reportsOf } from "../../src/modules/reporting/reports/dictionary";
import { median, type Metric, money, pending, show } from "../../src/modules/reporting/reports/metrics";
import pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { ROLES, type Role } from "../../src/auth/policy";
import { LEVEL3_ROLES } from "../../src/modules/org/schema";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { setStaffTarget } from "../../src/modules/commission/targets/targets";
import { createLead } from "../../src/modules/crm/leads/leads";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem, setLevel } from "../../src/modules/inventory/stock";
import { CHECKS, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { kpi, type KpiResult } from "../../src/modules/reporting/dashboards/dashboards";
import { fromKpi, fromTargets, loadReport, readKpi, wholeMonth } from "../../src/modules/reporting/reports/live";
import { decode, read, ReaderShapeError } from "../../src/modules/reporting/reports/readers";
import { filters as reportFilters, periodLabel as reportPeriod, readersOf, REPORT_IDS, reportIn, sortable } from "../../src/app/(app)/laporan/_components/load";
import { exportIn } from "../../src/app/(app)/laporan/_components/export";
import { loadReportPage } from "../../src/app/(app)/laporan/_components/data";
import { ReportPage, reportBody } from "../../src/app/(app)/laporan/_components/report-page";
import { kamusBody } from "../../src/app/(app)/laporan/kamus-kpi/body";
import { KAMUS_ROLES } from "../../src/app/(app)/laporan/kamus-kpi/data";
import type { ReportId } from "../../src/modules/reporting/reports/dictionary";
import { openShift } from "../../src/modules/cashier/shifts/shifts";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { createHarness, type Harness, testPool } from "../rls/harness";

const P = { from: "2026-10-01", to: "2026-10-31" };
const M = (rupiah: number): Metric => ({ kind: "money", rupiah });
const C = (value: number): Metric => ({ kind: "count", value });
const R = (num: number, den: number): Metric => ({ kind: "ratio", num, den });
const D = (seconds: number): Metric => ({ kind: "duration", seconds });
const NONE: Metric = { kind: "unavailable", reason: "no_data" };

// ── dictionary ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("KPI dictionary K1–K27 (UX-59)", () => {
  const prd = readFileSync(join(__dirname, "../../tests/contracts/02-prd-contracts.md"), "utf8");
  const appendix = prd.split("## Appendix A — KPI Dictionary (K1–K29)")[1].split("\n## ")[0];
  const rows = new Map(appendix.split("\n").filter((l) => /^\| K\d+ \|/.test(l)).map((l) => {
    const c = l.split(" | ").map((x) => x.replace(/^\| /, "").replace(/ \|$/, ""));
    return [c[0], { kpi: c[1], definition: c[2], attribution: c[3], sources: c[4] }] as const;
  }));

  it("has exactly K1–K29, in order, each equal to its Appendix A row", () => {
    expect(DICTIONARY.map((k) => k.id)).toEqual(Array.from({ length: 29 }, (_, i) => `K${i + 1}`));
    expect(rows.size).toBe(29);
    for (const k of DICTIONARY) expect(k.spec, k.id).toEqual(rows.get(k.id));
  });

  it("every entry has Indonesian label, definition, attribution, sources and a version", () => {
    for (const k of DICTIONARY) {
      expect(k.label, k.id).toBe(k.spec.kpi); // Appendix A labels are already Bahasa Indonesia
      for (const f of [k.definition, k.attribution, k.sources]) expect(f.length, k.id).toBeGreaterThan(3);
      expect(k.definition, k.id).not.toBe(k.spec.definition);
      expect([k.version, k.since], k.id).toEqual(["K4", "K12", "K17"].includes(k.id) ? [2, "2026-12-24"] : [1, undefined]); // 0235: a new definition counts from a day
    }
    expect(BY_ID.get("K7")!.markers.map((m) => m.kind)).toContain("estimasi");
    expect(DICTIONARY.filter((k) => k.markers.some((m) => m.kind === "draf")).map((k) => k.id)).toEqual(["K28", "K29"]);
    expect(BY_ID.get("K11")!.versionedBy).toBe("SET-22");
    expect(BY_ID.get("K21")!.versionedBy).toBe("SET-22");
    // store words never appear (P-13 glossary)
    const all = JSON.stringify(DICTIONARY.map((k) => ({ ...k, spec: undefined })));
    for (const w of ["Keranjang", "Checkout", "Pesanan", "Pembeli", "Pengiriman"]) expect(all).not.toContain(w);
  });

  it("every K20–K27 is used by a report and every report links into the dictionary", () => {
    for (const id of ["K20", "K21", "K22", "K23", "K24", "K25", "K26", "K27"] as const) expect(reportsOf(id).length, id).toBeGreaterThan(0);
    expect(REPORTS.pasien.kpis).toContain("K21");
    expect(definitionHref("K21")).toBe("/laporan/kamus-kpi#k21");
  });
});

// ── K20 / K22 / K23 facts ──────────────────────────────────────────────────────────────────────────────────────────────────
// I1 A P1  2026-10-02 shift SH1: product 333,000 + product 222,000                       → sale 555,000
// I2 A P2  2026-10-03 shift SH1: service 1,500,000                                         → 1,500,000
// I3 A P2  2026-10-04 shift SH2: package 3,000,000 (sold once)                             → 3,000,000
// I4 A P3  2026-10-05 shift SH2: redemption 600,000 only                                   → 0 (not counted in K20)
// I5 A P1  2026-10-06 shift SH2: top_up 1,000,000 only                                     → 0
// I6 A P4  2026-10-07 shift SH2: service 400,000, VOID                                     → excluded
// I7 B P5  2026-10-10 shift SH3: service 750,000 + consultation 150,000                     → 900,000
// I8 A P3  2026-09-20 (before the period, no shift): service 2,000,000                      → K22 only
// I9 A P6  2026-10-12 no shift: product 100,000                                             → K23 "tanpa shift"
// Reductions: R1 refund of I1's serum 333,000 on 2026-10-09 (A, P1); R2 cancelled unpaid remainder of I8-style package? no —
//             R2 cancelled unpaid package remainder 1,000,000 of I3 on 2026-10-20 (A, P2); R3 refund 50,000 on 2026-11-02 (outside).
const invoices: Invoice[] = [
  { id: "I1", branch: "A", patient: "P1", day: "2026-10-02", state: "issued", shift: "SH1", lines: [{ kind: "product", value: 333_000 }, { kind: "product", value: 222_000 }] },
  { id: "I2", branch: "A", patient: "P2", day: "2026-10-03", state: "issued", shift: "SH1", lines: [{ kind: "service", value: 1_500_000 }] },
  { id: "I3", branch: "A", patient: "P2", day: "2026-10-04", state: "issued", shift: "SH2", lines: [{ kind: "package", value: 3_000_000 }] },
  { id: "I4", branch: "A", patient: "P3", day: "2026-10-05", state: "issued", shift: "SH2", lines: [{ kind: "redemption", value: 600_000 }] },
  { id: "I5", branch: "A", patient: "P1", day: "2026-10-06", state: "issued", shift: "SH2", lines: [{ kind: "top_up", value: 1_000_000 }] },
  { id: "I6", branch: "A", patient: "P4", day: "2026-10-07", state: "void", shift: "SH2", lines: [{ kind: "service", value: 400_000 }] },
  { id: "I7", branch: "B", patient: "P5", day: "2026-10-10", state: "issued", shift: "SH3", lines: [{ kind: "service", value: 750_000 }, { kind: "consultation", value: 150_000 }] },
  { id: "I8", branch: "A", patient: "P3", day: "2026-09-20", state: "issued", shift: null, lines: [{ kind: "service", value: 2_000_000 }] },
  { id: "I9", branch: "A", patient: "P6", day: "2026-10-12", state: "issued", shift: null, lines: [{ kind: "product", value: 100_000 }] },
];
const reductions: SaleReduction[] = [
  { invoice: "I1", branch: "A", patient: "P1", day: "2026-10-09", amount: 333_000, why: "refund" },
  { invoice: "I3", branch: "A", patient: "P2", day: "2026-10-20", amount: 1_000_000, why: "cancelled_unpaid_package" },
  { invoice: "I7", branch: "B", patient: "P5", day: "2026-11-02", amount: 50_000, why: "refund" },
];

describe("K20 Rata-rata transaksi", () => {
  it("equals its fixture", () => {
    // K3 all: 555,000 + 1,500,000 + 3,000,000 + 900,000 + 100,000 = 6,055,000 − 333,000 − 1,000,000 = 4,722,000
    // counted invoices (sale > 0, issued, in period): I1 I2 I3 I7 I9 = 5 → 4,722,000 / 5 = 944,400
    expect(k20(invoices, reductions, P)).toEqual({ k3: M(4_722_000), invoices: C(5), average: M(944_400) });
    // A: 555,000 + 1,500,000 + 3,000,000 + 100,000 − 1,333,000 = 3,822,000 over 4 = 955,500; B: 900,000 / 1
    expect(k20(invoices, reductions, P, "A").average).toEqual(M(955_500));
    expect(k20(invoices, reductions, P, "B")).toEqual({ k3: M(900_000), invoices: C(1), average: M(900_000) });
  });
  it("rounds half away from zero; no invoice is no data, not Rp0", () => {
    const three: Invoice[] = ["a", "b", "c"].map((id, i) => ({ id, branch: "A", patient: "P", day: "2026-10-01", state: "issued", shift: null,
      lines: [{ kind: "service", value: [100_000, 100_000, 100_001][i] }] }));
    expect(k20(three, [], P).average).toEqual(M(100_000)); // 300,001 / 3 = 100,000.33
    const two: Invoice[] = three.slice(0, 2).map((x, i) => ({ ...x, lines: [{ kind: "service", value: [1, 2][i] }] }));
    expect(k20(two, [], P).average).toEqual(M(2)); // 1.5 → 2
    expect(k20([], [], P).average).toEqual(NONE);
    expect(show(k20([], [], P).average)).toBe("Belum ada data");
  });
});

describe("K21 Churn", () => {
  // asOf 2026-10-31; 12-month window (2025-10-31, 2026-10-31]; dormant 90 days → dormant window (2026-08-02, 2026-10-31].
  const visits: VisitFact[] = [
    { patient: "P1", branch: "A", day: "2026-10-02" }, // active, recent
    { patient: "P2", branch: "A", day: "2026-03-10" }, { patient: "P2", branch: "B", day: "2026-06-01" }, // churned, last at B
    { patient: "P3", branch: "A", day: "2026-08-02" }, // exactly 90 days before: no visit in the last 90 days → churned
    { patient: "P4", branch: "B", day: "2026-08-03" }, // 89 days: active
    { patient: "P5", branch: "A", day: "2025-10-31" }, // exactly 12 months before: outside the window
    { patient: "P6", branch: "A", day: "2025-11-01" }, // inside the window, churned
    { patient: "P7", branch: "B", day: "2026-11-05" }, // after asOf: ignored
  ];
  it("equals its fixture with SET-22 = 90 days", () => {
    // active: P1 P2 P3 P4 P6 = 5; churned: P2 P3 P6 = 3 → 3 / 5 = 60.0%; last-visit branch: A {P1,P3,P6} 2/3, B {P2,P4} 1/2
    const r = k21(visits, "2026-10-31");
    expect(r.churn).toEqual(R(3, 5));
    expect(show(r.churn)).toBe("60,0%");
    expect(r.byBranch).toEqual([{ branch: "A", churn: R(2, 3) }, { branch: "B", churn: R(1, 2) }]);
  });
  it("a SET-22 change versions the result; out-of-bounds is refused", () => {
    // dormant 60: window (2026-09-01, …]: P3 (08-02) and P4 (08-03) now churned → P2 P3 P4 P6 = 4 / 5
    expect(k21(visits, "2026-10-31", 60).churn).toEqual(R(4, 5));
    expect(() => k21(visits, "2026-10-31", 13)).toThrow(RangeError);
    expect(() => k21(visits, "2026-10-31", 366)).toThrow(RangeError);
    expect(k21([], "2026-10-31").churn).toEqual(NONE);
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
  });
});

describe("K22 Pasien teratas / LTV", () => {
  it("equals its fixture", () => {
    // to 2026-10-31: P2 1,500,000 + 3,000,000 − 1,000,000 = 3,500,000; P3 2,000,000 (I8; I4 redemption excluded);
    // P5 900,000 (R3 after asOf); P1 555,000 − 333,000 = 222,000 (I5 top-up excluded); P6 100,000; P4 voided → absent
    const r = k22(invoices, reductions, "2026-10-31");
    expect(r.rows.map((x) => [x.patient, x.ltv])).toEqual([
      ["P2", M(3_500_000)], ["P3", M(2_000_000)], ["P5", M(900_000)], ["P1", M(222_000)], ["P6", M(100_000)],
    ]);
    expect(k22(invoices, reductions, "2026-11-30").rows.find((x) => x.patient === "P5")!.ltv).toEqual(M(850_000));
    expect(k22(invoices, reductions, "2026-10-31", 2).rows).toHaveLength(2);
  });
  it("a family member's redemption never moves value from the package owner", () => {
    const fam: Invoice[] = [
      { id: "PK", branch: "A", patient: "OWNER", day: "2026-10-01", state: "issued", shift: null, lines: [{ kind: "package", value: 2_000_000 }] },
      { id: "RD", branch: "A", patient: "CHILD", day: "2026-10-05", state: "issued", shift: null, lines: [{ kind: "redemption", value: 500_000 }] },
    ];
    expect(k22(fam, [], "2026-10-31").rows.map((x) => [x.patient, x.ltv])).toEqual([["OWNER", M(2_000_000)]]);
  });
});

describe("K23 Penjualan dan uang masuk per shift", () => {
  const payments: PaymentFact[] = [
    { branch: "A", day: "2026-10-02", shift: "SH1", amount: 555_000, method: "cash", simulated: false },
    { branch: "A", day: "2026-10-03", shift: "SH1", amount: 1_500_000, method: "qris", simulated: false },
    { branch: "A", day: "2026-10-03", shift: "SH1", amount: 9_999, method: "qris", simulated: true }, // never K1
    { branch: "A", day: "2026-10-04", shift: "SH2", amount: 3_000_000, method: "edc", simulated: false },
    { branch: "A", day: "2026-10-05", shift: "SH2", amount: 600_000, method: "balance", simulated: false }, // balance use: not new cash
    { branch: "B", day: "2026-10-10", shift: "SH3", amount: 900_000, method: "transfer", simulated: false },
  ];
  const refunds = [{ branch: "A", day: "2026-10-09", shift: "SH2", amount: 333_000 }];
  const shifts = [{ id: "SH1", branch: "A", day: "2026-10-02" }, { id: "SH2", branch: "A", day: "2026-10-04" }, { id: "SH3", branch: "B", day: "2026-10-10" }];
  it("equals its fixture", () => {
    // SH1: K3 555,000 + 1,500,000 = 2,055,000; K1 2,055,000. SH2: K3 3,000,000 (I4, I5 not sales; I6 void); K1 3,000,000 − 333,000.
    // SH3 (B): 900,000 / 900,000. Tanpa shift (A): I9 100,000; no payment.
    expect(k23(shifts, invoices, payments, refunds, P).rows).toEqual([
      { shift: "SH1", branch: "A", day: "2026-10-02", k3: M(2_055_000), k1: M(2_055_000) },
      { shift: "SH2", branch: "A", day: "2026-10-04", k3: M(3_000_000), k1: M(2_667_000) },
      { shift: "SH3", branch: "B", day: "2026-10-10", k3: M(900_000), k1: M(900_000) },
      { shift: null, branch: "A", day: null, k3: M(100_000), k1: M(0) },
    ]);
  });
  it("R3 161ff9b9 F1 (pure): an overnight shift opened before the period is a row when it carries in-period facts, once; not otherwise", () => {
    const night = [{ id: "SHN", branch: "A", day: "2026-09-30" }];
    const inv: Invoice[] = [{ id: "IN", branch: "A", patient: "P", day: "2026-10-01", state: "issued", shift: "SHN", lines: [{ kind: "product", value: 250_000 }] }];
    const pay: PaymentFact[] = [{ branch: "A", day: "2026-10-01", shift: "SHN", amount: 250_000, method: "cash", simulated: false },
      { branch: "A", day: "2026-10-01", shift: "SHN", amount: 50_000, method: "cash", simulated: false }];
    expect(k23(night, inv, pay, [{ branch: "A", day: "2026-10-01", shift: "SHN", amount: 50_000 }], P).rows).toEqual([{ shift: "SHN", branch: "A", day: "2026-09-30", k3: M(250_000), k1: M(250_000) }]);
    expect(k23([...night, ...night], inv, pay, [], P).rows).toHaveLength(1); // listed once even if the reader repeats it
    expect(k23(night, [], [], [], P).rows).toEqual([]); // no in-period fact: not a row of this period
    expect(k23(night, [{ ...inv[0], day: "2026-09-30" }], [], [], P).rows).toEqual([]); // its only fact before the period
  });
  it("Panel 2 rule (Sol 2026-11-21: kept): an invoice issued before its cashier's shift opens is Tanpa shift; its payment counts in the shift that opened; totals reconcile", () => {
    const pre: Invoice[] = [{ id: "IP", branch: "A", patient: "P9", day: "2026-10-15", state: "issued", shift: null, lines: [{ kind: "product", value: 200_000 }] }];
    const auto = [{ id: "SHX", branch: "A", day: "2026-10-15" }];
    const paid: PaymentFact[] = [{ branch: "A", day: "2026-10-15", shift: "SHX", amount: 200_000, method: "cash", simulated: false }];
    const r = k23(auto, pre, paid, [], P).rows;
    expect(r).toEqual([{ shift: "SHX", branch: "A", day: "2026-10-15", k3: M(0), k1: M(200_000) }, { shift: null, branch: "A", day: null, k3: M(200_000), k1: M(0) }]);
    expect(r.reduce((x, y) => x + (y.k3 as { rupiah: number }).rupiah, 0)).toBe(r.reduce((x, y) => x + (y.k1 as { rupiah: number }).rupiah, 0));
  });
});

describe("K24 Waktu tunggu apotek", () => {
  const d = (branch: string, state: DispensingFact["state"], q: string, h: string | null): DispensingFact =>
    ({ branch, state, queuedAt: q, handedAt: h, handedDay: h ? h.slice(0, 10) : null });
  const ds = [
    d("A", "handed", "2026-10-02T09:00:00+07:00", "2026-10-02T09:12:00+07:00"), // 720 s
    d("A", "handed", "2026-10-02T10:00:00+07:00", "2026-10-02T10:05:30+07:00"), // 330 s
    d("A", "handed", "2026-10-03T11:00:00+07:00", "2026-10-03T11:40:00+07:00"), // 2,400 s
    d("A", "handed", "2026-10-04T11:00:00+07:00", "2026-10-04T11:07:00+07:00"), // 420 s
    d("A", "cancelled", "2026-10-04T12:00:00+07:00", null),
    d("A", "queued", "2026-10-05T12:00:00+07:00", null),
    d("B", "handed", "2026-10-05T08:00:00+07:00", "2026-10-05T08:03:00+07:00"), // 180 s
    d("A", "handed", "2026-09-30T08:00:00+07:00", "2026-09-30T09:00:00+07:00"), // outside
  ];
  it("equals its fixture", () => {
    // A: 330, 420, 720, 2,400 → (420 + 720) / 2 = 570 s = 9 menit 30 detik; all: 180, 330, 420, 720, 2,400 → 420 s
    expect(k24(ds, P, "A")).toEqual(D(570));
    expect(show(k24(ds, P, "A"))).toBe("9 menit 30 detik");
    expect(k24(ds, P)).toEqual(D(420));
    expect(k24(ds, { from: "2026-12-01", to: "2026-12-31" })).toEqual(NONE);
    expect(median([1, 2])).toBe(2);
  });
});

describe("K25 Performa kode promo", () => {
  const u = (promo: string, version: string, state: PromoUsageFact["state"], day: string | null, discount: number, lineValue: number, refundedInPeriod = 0): PromoUsageFact =>
    ({ promo, version, branch: "A", state, day, discount, lineValue, refundedInPeriod });
  const us = [
    u("HEMAT", "v1", "consumed", "2026-10-02", 50_000, 450_000),
    u("HEMAT", "v1", "consumed", "2026-10-03", 50_000, 950_000, 950_000), // refunded in the period
    u("HEMAT", "v2", "consumed", "2026-10-20", 75_000, 425_000),
    u("HEMAT", "v2", "reserved", null, 75_000, 425_000), // not used
    u("HEMAT", "v2", "reserved", "2026-10-21", 75_000, 425_000), // reserved on an open bill in the period: still not a use
    u("HEMAT", "v2", "released", null, 75_000, 425_000), // not used
    u("BARU", "v1", "consumed", "2026-09-30", 10_000, 90_000), // outside
  ];
  it("equals its fixture per code version", () => {
    expect(k25(us, P)).toEqual([
      { promo: "HEMAT", version: "v1", uses: C(2), discount: M(100_000), k3: M(450_000) },
      { promo: "HEMAT", version: "v2", uses: C(1), discount: M(75_000), k3: M(425_000) },
    ]);
  });
});

describe("K26 Kepuasan", () => {
  const s = (branch: string, day: string, score: number): SurveyFact => ({ branch, day, score });
  const ss = [s("A", "2026-10-01", 5), s("A", "2026-10-02", 4), s("A", "2026-10-03", 2), s("A", "2026-10-04", 1), s("B", "2026-10-05", 5), s("A", "2026-09-30", 1)];
  it("equals its fixture", () => {
    // all in period: 5, 4, 2, 1, 5 → 17 / 5 = 3.40; ≤ 2: 2 of 5 = 40.0%. A: 12 / 4 = 3.00, 2 / 4.
    expect(k26(ss, P)).toEqual({ average: { kind: "score", hundredths: 340 }, low: R(2, 5), responses: C(5) });
    expect(show(k26(ss, P).average)).toBe("3,40");
    expect(k26(ss, P, "A")).toEqual({ average: { kind: "score", hundredths: 300 }, low: R(2, 4), responses: C(4) });
    // 4, 5, 5 → 14 / 3 = 4.666… → 4.67
    expect(k26([s("A", "2026-10-01", 4), s("A", "2026-10-01", 5), s("A", "2026-10-01", 5)], P).average).toEqual({ kind: "score", hundredths: 467 });
    expect(k26([], P)).toEqual({ average: NONE, low: NONE, responses: C(0) });
    expect(() => k26([s("A", "2026-10-01", 6)], P)).toThrow(RangeError);
  });
});

describe("K27 Aktivitas dokter", () => {
  const ex = (doctor: string, state: ExamFact["state"], createdAt: string, checkedInAt: string, signedAt: string | null): ExamFact =>
    ({ doctor, branch: "A", state, createdAt, checkedInAt, signedAt, signedDay: signedAt ? signedAt.slice(0, 10) : null });
  const exams = [
    ex("D1", "signed", "2026-10-02T09:10:00+07:00", "2026-10-02T09:00:00+07:00", "2026-10-02T09:45:00+07:00"), // 45 min
    ex("D1", "signed", "2026-10-03T10:05:00+07:00", "2026-10-03T10:00:00+07:00", "2026-10-03T10:20:00+07:00"), // 20 min
    ex("D1", "signed", "2026-10-04T13:00:00+07:00", "2026-10-04T12:55:00+07:00", "2026-10-04T14:55:00+07:00"), // 120 min
    ex("D1", "draft", "2026-10-30T08:00:00+07:00", "2026-10-30T07:50:00+07:00", null), // 40 h before asOf: unsigned > 24 h
    ex("D1", "draft", "2026-10-31T10:00:00+07:00", "2026-10-31T09:50:00+07:00", null), // 14 h: not yet
    ex("D2", "signed", "2026-09-30T10:00:00+07:00", "2026-09-30T09:00:00+07:00", "2026-09-30T11:00:00+07:00"), // outside
  ];
  const rq = (doctor: string | null, state: RequestFact["state"], decidedDay: string | null): RequestFact => ({ doctor, branch: "A", state, decidedDay });
  const requests = [rq("D1", "approved", "2026-10-02"), rq("D1", "declined", "2026-10-03"), rq("D1", "pending", null), rq("D1", "cancelled", "2026-10-04"),
    rq("D2", "approved", "2026-10-05"), rq(null, "approved", "2026-10-06")];
  it("equals its fixture", () => {
    // D1: signed 3; unsigned > 24 h at 2026-11-01T00:00+07 = 1; decided 2; median(20, 45, 120) = 45 min = 2,700 s.
    // D2: nothing signed in the period, 1 decided, median no data.
    expect(k27(exams, requests, P, "2026-11-01T00:00:00+07:00")).toEqual([
      { doctor: "D1", signed: C(3), unsignedOver24h: C(1), requestsDecided: C(2), checkInToSignature: D(2_700) },
      { doctor: "D2", signed: C(0), unsignedOver24h: C(0), requestsDecided: C(1), checkInToSignature: NONE },
    ]);
  });
});

describe("K28 Waktu tunggu pasien and K29 Pemakaian ruang dan alat (draft)", () => {
  it("K28: the median over the visits already cared for; the waiting ones are said, not measured; care stamped before check-in waits 0", () => {
    const v = (min: number | null, branch = "A", day = "2026-10-02") => ({ branch_id: branch, day, checked_in_at: "2026-10-02T09:00:00+07:00", care_at: min === null ? null : new Date(Date.parse("2026-10-02T09:00:00+07:00") + min * 60_000).toISOString() });
    const d = decode.k28({ from: P.from, to: P.to, visits: [v(10), v(30), v(null), v(20, "B"), v(-5), v(500, "A", "2026-11-01")] });
    expect(k28(d.vs, d.period)).toEqual({ wait: D(15 * 60), cared: 4, visits: 5 }); // -5→0, 10, 20, 30
    expect(k28(d.vs, d.period, "B")).toEqual({ wait: D(1200), cared: 1, visits: 1 });
    expect(k28([], P)).toEqual({ wait: { kind: "unavailable", reason: "no_data" }, cared: 0, visits: 0 });
  });
  it("K29: rooms and devices apart; one without an open minute has no share and is not in the total", () => {
    const x = (kind: string, id: string, booked: number, open: number) => ({ kind, id, branch_id: "A", label: id, device_type: kind === "device" ? "laser" : null, booked, open });
    const r = k29(decode.k29({ resources: [x("room", "R1", 60, 480), x("room", "R2", 0, 480), x("room", "R3", 30, 0), x("device", "D1", 120, 480)] }));
    expect([r.rooms, r.devices]).toEqual([R(60, 960), R(120, 480)]);
    expect(r.rows.map((y) => y.use)).toEqual([R(60, 480), R(0, 480), { kind: "unavailable", reason: "no_data" }, R(120, 480)]);
    const idle = k29(decode.k29({ resources: [x("room", "R1", 0, 480), x("device", "D1", 5, 480)] })); // no booking named a room: unknown, not 0%
    expect([idle.rooms, idle.rows[0].use, idle.devices]).toEqual([{ kind: "unavailable", reason: "no_data" }, { kind: "unavailable", reason: "no_data" }, R(5, 480)]);
    expect(() => decode.k29({ resources: [x("staff", "S1", 1, 1)] })).toThrow(ReaderShapeError);
  });
});

// ── K20–K27 reader payloads (slice 4): the JSON each report_kNN returns, decoded at the boundary, gives the SAME fixture numbers
// through the same calculator (the SQL migration is pending a slot; its DB proof runs on a throwaway database, see the handoff).
describe("K20–K27 reader boundary (decode → calculator = fixture)", () => {
  const inv = invoices.map((i) => ({ id: i.id, branch_id: i.branch, day: i.day, state: i.state, shift_id: i.shift,
    sale_value: i.state === "issued" ? i.lines.filter((l) => !["redemption", "top_up"].includes(l.kind)).reduce((x, l) => x + l.value, 0) : 0 }));
  const red = reductions.map((r) => ({ invoice_id: r.invoice, branch_id: r.branch, day: r.day, amount: String(r.amount), why: r.why }));
  it("K20: the reader's invoices (sale value at issue) and reductions in the period", () => {
    const inP = (d: string) => d >= P.from && d <= P.to;
    const d = decode.k20({ from: P.from, to: P.to, invoices: inv.filter((x) => inP(x.day)), reductions: red.filter((x) => inP(x.day)) });
    expect(k20(d.invoices, d.reductions, d.period)).toEqual({ k3: M(4_722_000), invoices: C(5), average: M(944_400) });
  });
  it("K21: last visit per patient in the window + SET-22 days", () => {
    const d = decode.k21({ as_of: "2026-10-31", dormant_days: 90, visits: [
      { patient: "P1", branch_id: "A", day: "2026-10-02" }, { patient: "P2", branch_id: "B", day: "2026-06-01" }, { patient: "P3", branch_id: "A", day: "2026-08-02" },
      { patient: "P4", branch_id: "B", day: "2026-08-03" }, { patient: "P6", branch_id: "A", day: "2025-11-01" }] });
    expect(k21(d.visits, d.asOf, d.dormantDays).churn).toEqual(R(3, 5));
    // the reader's SET-22 value is used, not the default: 60 days churns P4 (2026-08-03) too
    const d60 = decode.k21({ as_of: "2026-10-31", dormant_days: "60", visits: [{ patient: "P4", branch_id: "B", day: "2026-08-03" }] });
    expect(d60.dormantDays).toBe(60);
    expect(k21(d60.visits, d60.asOf, d60.dormantDays).churn).toEqual(R(1, 1));
  });
  it("K22: rows decoded (MRN always, name only when the reader sends it)", () => {
    const rows = decode.k22({ rows: [{ patient: "P2", mrn: "RM-2", name: null, ltv: "3500000", by_branch: [{ branch_id: "A", value: 3_500_000 }] }] });
    expect(rows).toEqual([{ patient: "P2", mrn: "RM-2", name: null, ltv: 3_500_000, byBranch: [{ branch: "A", value: 3_500_000 }] }]);
  });
  it("K23: shifts, invoices with the derived shift, payments and cash refunds", () => {
    const d = decode.k23({ from: P.from, to: P.to,
      shifts: [{ id: "SH1", branch_id: "A", day: "2026-10-02" }, { id: "SH2", branch_id: "A", day: "2026-10-04" }, { id: "SH3", branch_id: "B", day: "2026-10-10" }],
      invoices: inv.filter((x) => x.day >= P.from),
      payments: [{ branch_id: "A", day: "2026-10-02", shift_id: "SH1", amount: 555_000, method: "cash", simulated: false },
        { branch_id: "A", day: "2026-10-03", shift_id: "SH1", amount: 1_500_000, method: "qris", simulated: false },
        { branch_id: "A", day: "2026-10-03", shift_id: "SH1", amount: 9_999, method: "qris", simulated: true },
        { branch_id: "A", day: "2026-10-04", shift_id: "SH2", amount: 3_000_000, method: "edc", simulated: false },
        { branch_id: "A", day: "2026-10-05", shift_id: "SH2", amount: 600_000, method: "balance", simulated: false },
        { branch_id: "B", day: "2026-10-10", shift_id: "SH3", amount: 900_000, method: "transfer", simulated: false }],
      cash_refunds: [{ branch_id: "A", day: "2026-10-09", shift_id: "SH2", amount: 333_000 }] });
    expect(k23(d.shifts, d.invoices, d.payments, d.refunds, d.period).rows).toEqual([
      { shift: "SH1", branch: "A", day: "2026-10-02", k3: M(2_055_000), k1: M(2_055_000) }, { shift: "SH2", branch: "A", day: "2026-10-04", k3: M(3_000_000), k1: M(2_667_000) },
      { shift: "SH3", branch: "B", day: "2026-10-10", k3: M(900_000), k1: M(900_000) }, { shift: null, branch: "A", day: null, k3: M(100_000), k1: M(0) }]);
  });
  it("K24 / K25 / K26 / K27 decode to the calculator inputs", () => {
    const d24 = decode.k24({ from: P.from, to: P.to, dispensings: [
      { branch_id: "A", state: "handed", queued_at: "2026-10-02T09:00:00+07:00", handed_at: "2026-10-02T09:12:00+07:00", handed_day: "2026-10-02" },
      { branch_id: "A", state: "handed", queued_at: "2026-10-02T10:00:00+07:00", handed_at: "2026-10-02T10:05:30+07:00", handed_day: "2026-10-02" }] });
    expect(k24(d24.ds, d24.period)).toEqual(D(525)); // (330 + 720) / 2
    const d25 = decode.k25({ from: P.from, to: P.to, usages: [
      { promo: "HEMAT", code: "HEMAT", version: "v1", version_no: 1, branch_id: "A", state: "consumed", day: "2026-10-02", discount: 50_000, line_value: 450_000, refunded_in_period: 0 },
      { promo: "HEMAT", code: "HEMAT", version: "v1", version_no: 1, branch_id: "A", state: "consumed", day: "2026-10-03", discount: 50_000, line_value: 950_000, refunded_in_period: "950000" }] });
    expect(k25(d25.us, d25.period)).toEqual([{ promo: "HEMAT", version: "v1", uses: C(2), discount: M(100_000), k3: M(450_000) }]);
    expect(d25.labels.get("v1")).toBe("HEMAT"); // the rule number is said only when several rules of the code are in the period
    const two = decode.k25({ from: P.from, to: P.to, usages: [["v1", 1], ["v2", 2]].map(([version, version_no]) => (
      { promo: "HEMAT", code: "HEMAT", version, version_no, branch_id: "A", state: "consumed", day: "2026-10-02", discount: 50_000, line_value: 450_000, refunded_in_period: 0 })) });
    expect([two.labels.get("v1"), two.labels.get("v2")]).toEqual(["HEMAT (aturan ke-1)", "HEMAT (aturan ke-2)"]);
    const d26 = decode.k26({ from: P.from, to: P.to, surveys: [5, 4, 2, 1, 5].map((score, i) => ({ branch_id: "A", day: `2026-10-0${i + 1}`, score })) });
    expect(k26(d26.ss, d26.period).average).toEqual({ kind: "score", hundredths: 340 });
    const d27 = decode.k27({ from: P.from, to: P.to, as_of: "2026-11-01T00:00:00+07:00", doctors: { D1: "Dr. Sintetis" },
      examinations: [{ doctor: "D1", branch_id: "A", state: "signed", created_at: "2026-10-02T09:10:00+07:00", signed_at: "2026-10-02T09:45:00+07:00", signed_day: "2026-10-02", checked_in_at: "2026-10-02T09:00:00+07:00" },
        { doctor: "D1", branch_id: "A", state: "draft", created_at: "2026-10-30T08:00:00+07:00", signed_at: null, signed_day: null, checked_in_at: "2026-10-30T07:50:00+07:00" }],
      requests: [{ doctor: "D1", branch_id: "A", state: "approved", decided_day: "2026-10-02" }] });
    expect(k27(d27.exams, d27.requests, d27.period, d27.asOf)).toEqual([{ doctor: "D1", signed: C(1), unsignedOver24h: C(1), requestsDecided: C(1), checkInToSignature: D(2_700) }]);
    expect(d27.names.get("D1")).toBe("Dr. Sintetis");
  });
  it.each([
    ["a missing part", () => decode.k20({ from: P.from, to: P.to, invoices: [] })],
    ["a fractional rupiah", () => decode.k20({ from: P.from, to: P.to, invoices: [{ ...inv[0], sale_value: "1.5" }], reductions: [] })],
    ["an unsafe rupiah", () => decode.k26({ from: P.from, to: P.to, surveys: [{ branch_id: "A", day: "2026-10-01", score: "9007199254740993" }] })],
    ["an impossible day", () => decode.k21({ as_of: "2026-02-30", dormant_days: 90, visits: [] })],
    ["an unknown state", () => decode.k24({ from: P.from, to: P.to, dispensings: [{ branch_id: "A", state: "lost", queued_at: "2026-10-01T00:00:00Z", handed_at: null, handed_day: null }] })],
    ["a bad instant", () => decode.k27({ from: P.from, to: P.to, as_of: "kemarin", doctors: {}, examinations: [], requests: [] })],
  ])("refuses %s (an error, never a value)", (_, f) => {
    expect(f).toThrow(ReaderShapeError);
  });
});

describe("report page filters (laporan/_components/load.ts)", () => {
  const now = new Date("2026-11-21T03:00:00Z"); // 10:00 WIB
  it("this month by default; last month; a valid range; anything else falls back to this month; malformed ?cabang ignored", () => {
    expect(reportFilters({}, now)).toEqual({ from: "2026-11-01", to: "2026-11-21", branch: null, preset: "bulan-ini" });
    expect(reportFilters({ periode: "bulan-lalu" }, now)).toEqual({ from: "2026-10-01", to: "2026-10-31", branch: null, preset: "bulan-lalu" });
    expect(reportFilters({ periode: "bulan-lalu" }, new Date("2026-01-10T03:00:00Z"))).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
    expect(reportFilters({ dari: "2026-10-01", sampai: "2026-10-15", cabang: "0190a3f2-0000-7000-8000-000000000001" }, now))
      .toEqual({ from: "2026-10-01", to: "2026-10-15", branch: "0190a3f2-0000-7000-8000-000000000001", preset: "rentang" });
    for (const q of [{ dari: "2026-10-15", sampai: "2026-10-01" }, { dari: "2025-01-01", sampai: "2026-10-01" }, { dari: "2026-02-30", sampai: "2026-03-01" }, { dari: "2026-10-01" }]) {
      expect(reportFilters(q, now), JSON.stringify(q)).toMatchObject({ from: "2026-11-01", to: "2026-11-21", preset: "bulan-ini" });
    }
    expect(reportFilters({ cabang: "x' or 1=1" }, now).branch).toBeNull();
    expect(reportPeriod({ from: "2026-10-01", to: "2026-10-31" })).toBe("1 Okt 2026 – 31 Okt 2026");
  });
});

// ── views ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SENTINEL = ["Pasien Sentinel", "081299990000", "Diagnosis Sentinel L70.0", "Catatan klinis sentinel"];
const props = (kpis: ReportKpi[], rows: Record<string, string | Metric>[] = []): ReportProps => ({
  title: "Laporan Pasien",
  period: { label: "Oktober 2026", from: "2026-10-01", to: "2026-10-31" },
  filter: { path: "/laporan/pasien", from: "2026-10-01", to: "2026-10-31", max: "2026-10-31", branches: [{ id: "a", name: "Cabang A" }, { id: "b", name: "Cabang B" }], branchId: null },
  generatedAt: "2026-10-31T17:00:00Z",
  exportHref: "/laporan/pasien/ekspor",
  kpis,
  table: { caption: "Pasien teratas", columns: [{ id: "kode", label: "Kode pasien" }, { id: "ltv", label: "Total penjualan", numeric: true }], rows },
  clearHref: "/laporan/pasien",
});
const html = (p: ReportProps, s: Parameters<typeof ReportView>[0]["state"]) => renderToStaticMarkup(ReportView({ props: p, state: s }));

describe("Scenario PR-95: report definition", () => {
  it("Laporan Pasien → definition of churn → the Kamus KPI entry", () => {
    const k21v = k21([{ patient: "P1", branch: "A", day: "2026-06-01" }, { patient: "P2", branch: "A", day: "2026-10-20" }], "2026-10-31");
    const h = html(props([{ id: "K21", metric: k21v.churn, basis: "1 dari 2 pasien aktif" }]), { kind: "ok" });
    const href = h.match(/href="([^"]+)"[^>]*aria-label="Definisi Pasien tidak kembali"|aria-label="Definisi Pasien tidak kembali"[^>]*href="([^"]+)"/);
    const target = href?.[1] ?? href?.[2];
    expect(target).toBe("/laporan/kamus-kpi#k21");
    const kamus = renderToStaticMarkup(KamusKpiView({ state: { kind: "ok", role: "owner" } }));
    const entry = kamus.split(`id="${anchor("K21")}"`)[1].split("</article>")[0];
    expect(entry).toContain("Pasien tidak kembali");
    expect(entry).toContain(BY_ID.get("K21")!.definition.replaceAll('"', "&quot;"));
    expect(entry).toContain("Cabang kunjungan terakhir");
    expect(entry).toContain("Kunjungan kedua dan pasien tidak kembali"); // the setting by its name in Pengaturan, not its code
    expect(entry).toContain('href="/laporan/pasien"');
  });
});

describe("Kamus KPI view (UX-59)", () => {
  const h = renderToStaticMarkup(KamusKpiView({ state: { kind: "ok", role: "owner" } }));
  it("lists K1–K27 with formula, attribution, source, version and markers", () => {
    expect(h.match(/<article /g)).toHaveLength(29);
    for (const k of DICTIONARY) expect(h).toContain(`id="${anchor(k.id)}"`);
    expect(h.match(/Versi 1/g)).toHaveLength(26);
    expect(h.match(/masih rancangan dan dapat berubah/g)).toHaveLength(2); // K28 and K29 say they are a draft
    expect(h.match(/Versi 2/g)).toHaveLength(3);
    expect(h).not.toMatch(/Definisi sementara|menunggu persetujuan|perlu keputusan/); // question 7: fixed on 24 December 2026
    expect(h).toContain("Ditetapkan 24 Desember 2026, kecuali yang bertanda Rancangan. Perubahan dibuat sebagai versi baru dengan tanggal.");
    expect(BY_ID.get("K14")!.definition).toContain("Hanya lead yang masuk pada jam buka");
    // codes stay in each entry's own "Kode" line: no setting, decision or KPI code in a definition or a note
    for (const k of DICTIONARY) for (const x of [k.label, k.definition, k.attribution, k.sources]) expect(x, k.id).not.toMatch(/\bK\d+\b|SET-|\b[A-Z]-\d+/);
    expect(h.match(/<details/g)).toHaveLength(29);
    expect(h).not.toMatch(/<details[^>]* open/); // closed until asked for
    expect(h).toContain("Estimasi");
    expect(h.match(/<main/g)).toHaveLength(1);
    // T-116 mount (browser run, 200 % text): the label column follows the entry's own width (a container query), never the viewport (WCAG 1.4.10).
    expect(h).toContain("@min-[30em]:grid-cols-[10rem_minmax(0,1fr)]");
    expect(h.split("<article ").slice(1).join("")).not.toMatch(/min-\[(700|1180)px\]/);
  });
  it("searches name, definition and code; a single match is open; no match offers the way back", () => {
    const found = (q: string, report?: ReportId) => renderToStaticMarkup(KamusKpiView({ state: { kind: "ok", role: "owner", q, report } }));
    const ids = (x: string) => [...x.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1]);
    expect(ids(found("TIDAK KEMBALI"))).toEqual(["K21"]);
    expect(found("tidak kembali")).toMatch(/<details[^>]* open/);
    expect(ids(found("k21"))).toEqual(["K21"]);
    expect(ids(found("churn", "stok"))).toEqual([]);
    expect(found("<b>")).toMatch(/Tidak ada angka yang cocok dengan &quot;&lt;b&gt;&quot;\..*href="\/laporan\/kamus-kpi"[^>]*>Hapus Filter/);
    expect(found("a", "pasien")).toContain('href="/laporan/kamus-kpi?laporan=stok&amp;cari=a"'); // the other report keeps the search
  });
  it("filters by report; loading and permission states", () => {
    const f = renderToStaticMarkup(KamusKpiView({ state: { kind: "ok", role: "owner", report: parseReport("operasional") } }));
    expect([...f.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1])).toEqual(["K12", "K20", "K23", "K24", "K28", "K29"]);
    expect(parseReport("tidak-ada")).toBeUndefined();
    expect(parseReport("__proto__")).toBeUndefined();
    const l = renderToStaticMarkup(KamusKpiView({ state: { kind: "loading" } }));
    expect(l).toContain('aria-busy="true"');
    expect(renderToStaticMarkup(KamusKpiView({ state: { kind: "permission" } }))).toContain("Anda tidak memiliki akses ke Kamus KPI.");
  });
});

// ── T-116 route mounts (UX-38, UX-59, PR-95): the page files, their error boundaries and the page BODIES they run. No database: the role gate refuses before any read, and `next/navigation` is
// stood in for. The eight routes of the report family: Penjualan, Perawatan, Pasien, Staf, Operasional, Stok, Marketing and the Kamus KPI (Scenario PR-95). ──
const MOUNTED: ReportId[] = ["penjualan", "perawatan", "pasien", "staf", "operasional", "stok", "marketing"]; // every report of the dictionary: a missing route fails the first test below
const ctxOf = (role: Role) => ({ kind: "ok", active: { context: { actingRole: role } } });
describe("T-116 route mounts: pages, error boundaries and page bodies (no database)", () => {
  it("each mounted route names its own report and exports only a default page and metadata (a Next page file may export nothing else); the title is the report's", async () => {
    for (const id of MOUNTED) {
      const m = await import(`../../src/app/(app)/laporan/${id}/page`);
      expect(Object.keys(m).sort(), id).toEqual(["default", "metadata"]);
      expect(m.metadata.title, id).toBe(REPORTS[id].title);
      const el = m.default({ searchParams: Promise.resolve({}) });
      expect([el.type, el.props.report], id).toEqual([ReportPage, id]); // a copy-pasted route would name another report
    }
    const k = await import("../../src/app/(app)/laporan/kamus-kpi/page");
    expect(Object.keys(k).sort()).toEqual(["default", "metadata"]);
    expect(k.metadata.title).toBe("Kamus KPI");
  });

  it("the family of routes is exactly the dictionary's plus Kamus KPI and the HYG-NAV-3 routes (atribusi, audit, terjadwal), gratis (P06) and the reports of PF-4, PF-6, PF-8 and GF-4", () => {
    const dir = join(__dirname, "../../src/app/(app)/laporan");
    const all = readdirSync(dir, { recursive: true }) as string[];
    const folders = (file: string) => all.filter((f) => new RegExp(`(^|/)${file}\\.tsx$`).test(f)).map((f) => f.replace(new RegExp(`/${file}\\.tsx$`), "")).sort();
    const reports = (Object.keys(REPORTS) as ReportId[]).sort();
    const nav3 = ["atribusi", "audit", "gratis", "laba-cabang", "paket", "pasien-hilang", "terjadwal"];
    expect(folders("page").filter((f) => f !== "page.tsx")).toEqual([...reports, "kamus-kpi", ...nav3, "stok/pemakaian", "stok/pemakaian/rincian"].sort()); // Pemakaian Bahan: a tab of Laporan Stok, with its boundary
    expect(folders("page")).toContain("page.tsx"); // the list of them, /laporan (19 §2.13)
    expect(folders("error")).toEqual([...reports, "kamus-kpi", ...nav3].sort()); // kamus-kpi has its own boundary (F1-24)
    for (const id of reports) expect(REPORTS[id].href, id).toBe(`/laporan/${id}`); // the nav row and the dictionary name the same path as the folder
  });

  it("loading: while the body streams, the page shows the report's title with a busy skeleton (Suspense fallback), never a figure", () => {
    for (const id of MOUNTED) {
      const el = ReportPage({ report: id, searchParams: Promise.resolve({}) });
      const out = renderToStaticMarkup(el.props.fallback);
      expect(out, id).toContain('aria-busy="true"');
      expect(out, id).toContain(REPORTS[id].title.replaceAll("&", "&amp;"));
      expect(out, id).not.toMatch(/Rp\s?\d|data-kpi/);
    }
  });

  it("error boundary: each mounted route shows its report's title, the 'Coba Lagi' recovery wired to retry, and never the error's own text", async () => {
    for (const id of MOUNTED) {
      const e = await import(`../../src/app/(app)/laporan/${id}/error`);
      const retry = vi.fn();
      const el = e.default({ error: new Error("rahasia: koneksi basis data putus"), retry });
      expect(el.props.retry, id).toBe(retry);
      const out = renderToStaticMarkup(el);
      expect(out.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1], id).toBe(REPORTS[id].title.replaceAll("&", "&amp;")); // PageTitle's h1
      expect(out, id).toContain("Laporan belum bisa dimuat.");
      expect(out, id).toContain('role="alert"');
      expect(out, id).toContain("Coba Lagi");
      expect(out, id).not.toContain("rahasia");
    }
  });

  it("reportBody gate: a role outside the report's nav row gets the permission state (title and message only: no figure, no definition link) BEFORE any read — there is no pool to read from", async () => {
    gate.pool = null;
    for (const id of MOUNTED) {
      gate.rc = ctxOf("fo_cashier"); // in no report's nav row
      const out = renderToStaticMarkup(await reportBody(id, Promise.resolve({})));
      expect(out, id).toContain(`Anda tidak memiliki akses ke ${REPORTS[id].title.toLowerCase().replaceAll("&", "&amp;")}.`);
      expect(out, id).toContain(REPORTS[id].title.replaceAll("&", "&amp;"));
      expect(out, id).not.toMatch(/Rp\s?\d|data-kpi|Definisi|Unduh/);
    }
  });

  it("reportBody: a signed-out request is redirected; an account with no context gets the permission state", async () => {
    gate.pool = null;
    gate.rc = { kind: "redirect", to: "/masuk" };
    await expect(reportBody("penjualan", Promise.resolve({}))).rejects.toThrow("NEXT_REDIRECT /masuk");
    gate.rc = { kind: "blocked", accountId: "x" };
    expect(renderToStaticMarkup(await reportBody("penjualan", Promise.resolve({})))).toContain("Anda tidak memiliki akses");
  });

  it("kamusBody: the static dictionary needs no pool — every role of its nav row reads all 27 entries, another role gets the permission state; ?laporan= filters, an unknown one shows all", async () => {
    gate.pool = null;
    expect([...KAMUS_ROLES].sort()).toEqual(["auditor", "central_cs", "finance", "manager", "marketing", "owner", "pharmacist", "purchasing"]); // the nav row "O F M MK CS PH PU AU"
    for (const r of KAMUS_ROLES) {
      gate.rc = ctxOf(r);
      expect(renderToStaticMarkup(await kamusBody(Promise.resolve({}))).match(/<article /g), r).toHaveLength(29);
    }
    // N13: a report the reader has is a link, another one only its name.
    gate.rc = ctxOf("purchasing");
    const mine = renderToStaticMarkup(await kamusBody(Promise.resolve({})));
    expect([...new Set([...mine.matchAll(/href="(\/laporan\/[a-z]+)"/g)].map((m) => m[1]))]).toEqual(["/laporan/stok"]);
    expect(mine).toMatch(new RegExp(`<span[^>]*>${REPORTS.penjualan.title.replace("&", "&amp;")}</span>`));
    gate.rc = ctxOf("fo_cashier");
    const no = renderToStaticMarkup(await kamusBody(Promise.resolve({})));
    expect(no).toContain("Anda tidak memiliki akses ke Kamus KPI.");
    expect(no).not.toMatch(/<article|data-kpi/);
    gate.rc = ctxOf("owner");
    const f = renderToStaticMarkup(await kamusBody(Promise.resolve({ laporan: "pasien" })));
    expect([...f.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1])).toEqual(["K10", "K11", "K21", "K22"]);
    expect(renderToStaticMarkup(await kamusBody(Promise.resolve({ laporan: "tidak-ada" }))).match(/<article /g)).toHaveLength(29);
    gate.rc = { kind: "redirect", to: "/masuk" };
    await expect(kamusBody(Promise.resolve({}))).rejects.toThrow("NEXT_REDIRECT /masuk");
    gate.rc = { kind: "blocked", accountId: "x" };
    expect(renderToStaticMarkup(await kamusBody(Promise.resolve({})))).toContain("Anda tidak memiliki akses ke Kamus KPI.");
  });

  it("Scenario PR-95 anchor: the dictionary body mounts the hash scroller in the ok state only (a permission state has no entry to scroll to); the effect itself is proved in the browser, not here (no DOM)", async () => {
    gate.pool = null;
    gate.rc = ctxOf("owner");
    const ok = await kamusBody(Promise.resolve({}));
    const kids = (ok as { props: { children: { type: unknown }[] } }).props.children;
    expect(kids.map((c) => (c.type as { name?: string }).name)).toEqual(["ScrollToHash", "KamusKpiView"]);
    gate.rc = ctxOf("fo_cashier");
    const no = await kamusBody(Promise.resolve({}));
    expect((no as { type: { name?: string } }).type.name).toBe("KamusKpiView"); // permission: the view alone, no scroller
    // the scroller reads only the URL's hash and renders nothing
    const src = readFileSync(join(__dirname, "../../src/app/(app)/laporan/kamus-kpi/scroll-to-hash.tsx"), "utf8");
    expect(src).toMatch(/^"use client";/);
    expect(src).toContain("window.location.hash");
    expect(src).toContain("return null;");
    expect(src).not.toMatch(/fetch\(|document\.cookie|localStorage|sessionStorage/);
  });

  it("only the loader sets the export link (HYG-AUDIT-22 Unduh): exportHref is the view's prop, set in load.ts for Owner and Finance only; no page links /ekspor", () => {
    const dir = join(__dirname, "../../src/app/(app)/laporan");
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.length).toBeGreaterThan(8);
    for (const f of files.filter((x) => !/(report-view\.tsx|load\.ts)$/.test(x))) expect(readFileSync(join(dir, f), "utf8"), f).not.toMatch(/exportHref|\/ekspor/);
    expect(readFileSync(join(dir, "_components/load.ts"), "utf8")).toMatch(/EXPORTERS\.includes\(role\) && readersOf\(report\)\.includes\(role\)/);
  });
});

describe("Laporan route group: layout follows the container, never the viewport (WCAG 1.4.10)", () => {
  it("no file under src/app/(app)/laporan carries a viewport breakpoint (sm: md: lg: xl: 2xl: min-[..]: max-[..]:)", () => {
    const dir = join(__dirname, "../../src/app/(app)/laporan");
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    const files = walk(dir).filter((f) => /\.(tsx|ts|css)$/.test(f));
    expect(files.length).toBeGreaterThan(20);
    const VIEWPORT = /(^|[\s"'`])((sm|md|lg|xl|2xl|max-sm|max-md|max-lg|max-xl):|min-\[[0-9.]+(px|rem|em)\]:|max-\[[0-9.]+(px|rem|em)\]:)/;
    for (const f of files) expect(readFileSync(f, "utf8").split("\n").filter((l) => !l.trimStart().startsWith("//") && VIEWPORT.test(l)), f).toEqual([]);
    // the guard bites: the two lines P1 shipped would have matched it
    expect(VIEWPORT.test('className="hidden min-w-0 overflow-x-auto min-[700px]:block"')).toBe(true);
    expect(VIEWPORT.test('className="grid min-w-0 gap-3 @min-[48em]:grid-cols-2"')).toBe(false);
  });
});

describe("Report view (UX-38): states, unavailable ≠ 0, no clinical content", () => {
  const kpis: ReportKpi[] = [
    { id: "K20", metric: money(944_400), basis: "Oktober 2026" },
    { id: "K22", label: "LTV rata-rata", metric: pending, basis: "Sejak kunjungan pertama" },
    { id: "K26", metric: { kind: "score", hundredths: 340 }, basis: "5 survei" },
  ];
  it("shows a patient's name and record number in one cell; without the name (marketing) the number alone", () => {
    const table = (ids: string[], row: Record<string, string>) => {
      const p = props(kpis, []);
      return html({ ...p, table: { caption: "Pasien teratas", columns: ids.map((id) => ({ id, label: id })), rows: [row] } }, { kind: "ok" });
    };
    const owner = table(["mrn", "name"], { mrn: "RM-7", name: "Sari Contoh" });
    expect(owner.match(/<th [^>]*scope="col"/g)).toHaveLength(1);
    expect(owner).toContain("Sari Contoh");
    expect(owner).toContain("RM-7");
    const marketing = table(["mrn"], { mrn: "RM-7" });
    expect(marketing.match(/<th [^>]*scope="col"/g)).toHaveLength(1);
    expect(marketing).toContain("RM-7");
  });

  it("renders values, unavailable distinct from Rp0, export, period, last generated, definitions", () => {
    const h = html(props(kpis, [{ kode: "PSN-0001", ltv: M(3_500_000) }, { kode: "PSN-0002", ltv: pending }]), { kind: "ok" });
    expect(h).toContain("Rp944.400");
    expect(h).toMatch(/data-kpi="K22" data-state="unavailable".*?Belum tersedia/);
    expect(h.split('data-kpi="K22"')[1].split("</li>")[0]).not.toContain("Rp0");
    expect(h).toMatch(/data-state="unavailable"[^>]*>Belum tersedia<\/td>/);
    expect(h).toContain("3,40");
    expect(h).toContain('href="/laporan/pasien/ekspor"');
    expect(h).toContain("Unduh");
    expect(h).toContain("Periode Oktober 2026");
    expect(h).toContain('dateTime="2026-10-31T17:00:00Z"');
    for (const id of ["k20", "k22", "k26"]) expect(h).toContain(`href="/laporan/kamus-kpi#${id}"`);
    // the table/list switch follows the CONTAINER's text size, never the viewport (WCAG 1.4.10: no sideways scroll at 200 % text)
    expect(h).toContain("@container");
    expect(h).toContain("@min-[32em]:block"); // up to three columns; wider tables wait for more room
    expect(h).toContain("@min-[32em]:hidden");
    expect(h.slice(h.indexOf("</header>"))).not.toContain("min-[700px]"); // the page header is shared and follows the window
  });
  it("sortable: ?urut orders one complete table by the number, not its text; unavailable last both ways; another table's key changes nothing (UX4D-09)", () => {
    const rp = (rupiah: number) => ({ kind: "money", rupiah }) as const;
    const t = { caption: "X", columns: [{ id: "c", label: "Cabang" }, { id: "u", label: "Uang", numeric: true }], rows: [{ c: "A", u: rp(900) }, { c: "B", u: "-" }, { c: "C", u: rp(1_000) }] };
    const order = (urut?: string) => sortable(t, "cabang", urut, (u) => `/x?urut=${u}`).rows.map((r) => r.c).join("");
    expect([order(), order("cabang.u.turun"), order("cabang.u.naik"), order("cabang.c.turun"), order("utama.u.turun"), order("cabang.zz.naik")]).toEqual(["ABC", "CAB", "ACB", "CBA", "ABC", "ABC"]);
    // a count of 1.000 or more sorts by its number too (Laporan Stok, Per cabang)
    const n = { caption: "X", columns: t.columns, rows: [900, 1_200, 0].map((v) => ({ c: String(v), u: { kind: "count", value: v } as const })) };
    expect(sortable(n, "cabang", "cabang.u.turun", (u) => u).rows.map((r) => r.c)).toEqual(["1200", "900", "0"]);
    const cols = sortable(t, "cabang", "cabang.u.turun", (u) => `/x?urut=${u}`).columns;
    expect(cols.map((c) => [c.sort?.href, c.sort?.dir])).toEqual([["/x?urut=cabang.c.naik", undefined], ["/x?urut=cabang.u.naik", "descending"]]);
  });
  it("omits Unduh when the role may not export", () => {
    expect(html({ ...props(kpis), exportHref: undefined }, { kind: "ok" })).not.toContain("Unduh");
  });
  it("every state, exactly one at a time", () => {
    const p = props(kpis);
    expect(html(p, { kind: "loading" })).toContain('aria-busy="true"');
    const perm = html(p, reportState({ allowed: false, ok: true, filtered: false, kpis, rows: 1, retryHref: "/x", object: "Laporan Pasien" }));
    expect(perm).toContain("Anda tidak memiliki akses ke Laporan Pasien.");
    expect(perm).not.toContain("Periode");
    const err = reportState({ allowed: true, ok: false, filtered: false, kpis, rows: 0, retryHref: "/laporan/pasien", object: "x" });
    expect(html(p, err)).toMatch(/role="alert".*Laporan belum bisa dimuat\..*href="\/laporan\/pasien"[^>]*>Coba Lagi/);
    expect(html(p, { kind: "blocked", reason: "Periode terkunci", unblock: "Owner dapat membuka periode" })).toContain("Periode terkunci.");
    const zeros: ReportKpi[] = [{ id: "K20", metric: NONE, basis: "x" }, { id: "K23", metric: M(0), basis: "x" }];
    expect(reportState({ allowed: true, ok: true, filtered: false, kpis: zeros, rows: 0, retryHref: "/x", object: "x" })).toEqual({ kind: "empty" });
    expect(html(p, { kind: "empty" })).toContain("Belum ada data untuk periode ini.");
    expect(reportState({ allowed: true, ok: true, filtered: true, kpis: zeros, rows: 0, retryHref: "/x", object: "x" })).toEqual({ kind: "filtered-empty" });
    expect(html(p, { kind: "filtered-empty" })).toMatch(/Tidak ada data untuk filter ini\..*href="\/laporan\/pasien"[^>]*>Hapus Filter/);
    // unknown is not nothing: a pending KPI keeps the report in "ok"
    expect(reportState({ allowed: true, ok: true, filtered: false, kpis: [{ id: "K20", metric: pending, basis: "x" }], rows: 0, retryHref: "/x", object: "x" })).toEqual({ kind: "ok" });
    for (const s of ["loading", "empty", "filtered-empty", "ok"] as const) expect(html(p, { kind: s }).match(/<main/g), s).toHaveLength(1);
    expect(html(p, { kind: "empty" })).not.toContain("Unduh");
  });
  it("renders text as text, and the model carries no patient name or clinical field", () => {
    const h = html(props(kpis, [{ kode: `<img src=x onerror="alert(1)">`, ltv: M(1) }]), { kind: "ok" });
    expect(h).not.toContain("<img");
    const facts = JSON.stringify({ invoices, reductions });
    for (const s of SENTINEL) expect(facts).not.toContain(s);
    // the calculator outputs keep only ids, codes, counts and money
    const out = JSON.stringify([k20(invoices, reductions, P), k22(invoices, reductions, "2026-10-31"), k27([], [], P, "2026-11-01T00:00:00Z")]);
    expect(Object.keys(JSON.parse(out)[1].rows[0]).sort()).toEqual(["byBranch", "ltv", "patient"]);
  });
});

// ── slice 2 (P1, on main f0bd3c44): the K1–K19 consumer on the real T-107 readers (dashboard_kpi 0126, target_list 0103). ──
const kr = (over: Partial<KpiResult>): KpiResult => ({ kpi: "k1", from: "2026-10-01", to: "2026-10-31", branch_id: null, as_of: "2026-11-20T00:00:00Z",
  total: null, by_dim: {}, by_branch: {}, by_grp1: {}, by_grp2: {}, extra: null, rows: null, ...over });
describe("fromKpi: units, ratios and unavailable semantics (crafted reader payloads)", () => {
  it("money KPIs keep integer rupiah; a period with no money rows is a real Rp0 flow, not 'unavailable'", () => {
    expect(fromKpi("K1", kr({ total: 3_500_000 }))[0].metric).toEqual(M(3_500_000));
    expect(fromKpi("K3", kr({ total: null }))[0].metric).toEqual(M(0));
    expect(fromKpi("K17", kr({ total: -150_000 }))[0].metric).toEqual(M(-150_000)); // a negative owed (paid ahead) stays signed
    // slice 3: a branch-scoped K17 payload (explicit branch or a manager's applied scope) is never a value — the paid net has no branch
    for (const total of [200_000, 0, -150_000, null]) expect(fromKpi("K17", kr({ total, branch_id: "b-1" }))[0].metric).toEqual({ kind: "unavailable", reason: "branch_unattributed" });
  });
  it("K4 with an undated cancellation is incomplete — never a partial total; complete K4 shows its total", () => {
    expect(fromKpi("K4", kr({ total: null, extra: { undated_cancellations: 2, complete: false } }))[0]).toMatchObject({ metric: { kind: "unavailable", reason: "incomplete" }, basis: expect.stringContaining("2 pembatalan tanpa tanggal") });
    expect(fromKpi("K4", kr({ total: 622_000, extra: { undated_cancellations: 0, complete: true } }))[0].metric).toEqual(M(622_000));
    expect(fromKpi("K4", kr({ total: 10, extra: null }))[0].metric).toEqual({ kind: "unavailable", reason: "incomplete" });
  });
  it("K5 with pre-cutover residue and K7 with an uncosted movement are incomplete; K7 estimasi is marked, not hidden", () => {
    expect(fromKpi("K5", kr({ total: 3_900_000, by_dim: { incomplete: 1 } }))[0].metric).toEqual({ kind: "unavailable", reason: "incomplete" });
    expect(fromKpi("K5", kr({ total: 3_900_000, by_dim: { packages_expiring_30: 300_000 } }))[0].metric).toEqual(M(3_900_000));
    expect(fromKpi("K7", kr({ total: 2_145_000, by_dim: { uncosted: 1 } }))[0].metric).toEqual({ kind: "unavailable", reason: "incomplete" });
    expect(fromKpi("K7", kr({ total: 2_145_000, by_dim: { estimasi: 3 } }))[0]).toMatchObject({ metric: M(2_145_000), basis: expect.stringContaining("estimasi") });
  });
  it("ratios keep numerator and denominator; an empty denominator is no data, never 0 %", () => {
    expect(fromKpi("K8", kr({ by_dim: { consultation: 2, purchase: 1 } }))[0].metric).toEqual(R(1, 2));
    expect(fromKpi("K8", kr({ by_dim: {} }))[0].metric).toEqual(NONE);
    expect(fromKpi("K12", kr({ extra: { booked: 6, failed: 2 } }))[0].metric).toEqual(R(2, 6));
    expect(fromKpi("K15", kr({ extra: { covered_minutes: 60, rostered_minutes: 960 } }))[0].metric).toEqual(R(60, 960));
    expect(fromKpi("K11", kr({ by_dim: { new: 4, second_visit: 1 } }))[0].metric).toEqual(R(1, 4));
    expect(fromKpi("K9", kr({ by_dim: { recommended_count: 3, recommended_value: 2_566_000, selected_30_count: 1, selected_30_value: 1_500_000 } })).map((k) => k.metric))
      .toEqual([R(1, 3), R(1_500_000, 2_566_000)]);
    expect(fromKpi("K10", kr({ by_dim: { new: 4, returning: 2 } })).map((k) => k.metric)).toEqual([C(4), C(2)]);
  });
  it("K14: minutes → exact seconds; the SLA share is labelled by sla_mix (thresholds at entry), never today's sla_minutes; no leads = no data", () => {
    const k = fromKpi("K14", kr({ extra: { leads: 4, answered: 3, median_minutes: 10.5, within_15m: 1, within_sla: 2, sla_minutes: 30,
      sla_mix: [{ minutes: 15, leads: 2, within: 1 }, { minutes: 30, leads: 2, within: 1 }] } }));
    expect(k.map((x) => x.metric)).toEqual([D(630), R(1, 4), R(2, 4)]);
    expect(k[2].basis).toContain("Batas 15 menit: 1 dari 2 · Batas 30 menit: 1 dari 2");
    expect(k.map((x) => `${x.label} ${x.basis}`).join(" ")).not.toMatch(/≤ 30 menit/);
    expect(fromKpi("K14", kr({ extra: { leads: 0, answered: 0, median_minutes: null, within_15m: 0, within_sla: 0, sla_minutes: 15, sla_mix: [] } }))[0].metric).toEqual(NONE);
  });
  it("the line under a figure names what the reader counted: leads in opening hours (K14), the second visit's day limit (K11), commission owed at the end of the period (K17)", () => {
    const k14 = { leads: 4, answered: 3, median_minutes: 10, within_15m: 1, within_sla: 2, sla_minutes: 15, sla_mix: [] };
    expect(fromKpi("K14", kr({ extra: k14 })).slice(0, 2).map((k) => k.basis)).toEqual(["3 dari 4 lead pada jam buka sudah dijawab", "1 dari 4 lead pada jam buka"]);
    expect(fromKpi("K14", kr({ extra: { ...k14, leads: 0 } }))[0].basis).toContain("jam buka");
    expect(fromKpi("K11", kr({ by_dim: { new: 4, second_visit: 1 } }))[0].basis).toBe("1 dari 4 pasien baru datang lagi dalam 60 hari, atau batas lain bila diubah di Pengaturan");
    expect(fromKpi("K17", kr({ total: 1 }))[0].basis).toBe("Hak komisi yang belum dibayar, per 31 Okt 2026");
  });
  it("K18 is three counts; reader bigints that arrive as strings stay exact", () => {
    expect(fromKpi("K18", kr({ by_dim: { below_min: 1, expiring: 1, variance: 1 } })).map((k) => k.metric)).toEqual([C(1), C(1), C(1)]);
    expect(fromKpi("K1", kr({ total: "5272000" as unknown as number }))[0].metric).toEqual(M(5_272_000));
  });
  it("K19 from target_list: BCs with a target only; money ÷ money; none = no data", () => {
    const row = (is_bc: boolean, target: number | null, actual: number) => ({ staff_id: "s", staff: "x", is_bc, target: target === null ? null : { id: "t", closing_value_target: target, plans_target: null, set_at: "" },
      closing_value_actual: actual, branch_closing_value: null, plans_actual: 0, attainment_bps: null,
      scorecard: { completed_services: 0, executed_minutes: 0, rostered_minutes: 0, utilization_bps: null, commission_gross: 0, commission_adjustments: 0, commission_net: 0 } });
    // the T-107 D-07 example (tests/reporting/dashboards.test.ts K19): BC1 closed 5,122,000 of 6,000,000 (the S4a consultation is not
    // closing value), BC3 0 of 2,000,000; a BC without a target and a non-BC with one stay out of both the sum and the count
    const t = fromTargets({ role: "owner", period: "2026-10", period_kind: "bulanan", branch_id: null, can_set: true,
      rows: [row(true, 6_000_000, 5_122_000), row(true, 2_000_000, 0), row(true, null, 900_000), row(false, 1_000_000, 1)] });
    expect(t.map((k) => k.metric)).toEqual([R(5_122_000, 8_000_000), M(5_122_000)]);
    expect(t.map((k) => show(k.metric))).toEqual(["64,0%", "Rp5.122.000"]);
    expect(t[0].basis).toContain("2 BC dengan target · Oktober 2026");
    expect(fromTargets({ role: "owner", period: "2026-10", period_kind: "bulanan", branch_id: null, can_set: true, rows: [] })[0].metric).toEqual(NONE);
  });
  it("wholeMonth: only a full calendar month maps to a target period", () => {
    expect([wholeMonth("2026-10-01", "2026-10-31"), wholeMonth("2026-02-01", "2026-02-28"), wholeMonth("2026-10-01", "2026-10-30"), wholeMonth("2026-10-02", "2026-10-31")])
      .toEqual(["2026-10", "2026-02", null, null]);
  });
});

describe("loadReport on the real readers (PostgreSQL; role scoping, branch scope, unavailable semantics)", () => {
  let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
  type T = { tenantId: string; b1: string; b2: string };
  type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
  const WIDE: string[] = ROLES.filter((r) => !(LEVEL3_ROLES as readonly string[]).includes(r));
  const key = () => crypto.randomUUID();
  const tenant = async (name: string): Promise<T> => {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
    const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
    return { tenantId, b1: await br("LP-A"), b2: await br("LP-B") };
  };
  const person = async (t: T, role: Role, ...branches: string[]): Promise<P> => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`lap${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Laporan ${n}` });
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
    return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
  };
  const as = async <X>(p: P, fn: (db: pg.PoolClient) => Promise<X>) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
  const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : String(e)));
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  let A: T; let B: T; let OWN: P; let FIN: P; let MGR: P; let MGRB: P; let MK: P; let FO: P; let FOB: P; let BC: P; let BOWN: P;
  const pay = async (fo: P, item: string, amount: number) => {
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { counter: true }));
    await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
    await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  };

  beforeAll(async () => {
    process.env.DEPLOY_ENV = "local"; // the target writer's production go-live gate (as tests/commission/targets.test.ts)
    h = await createHarness();
    app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
    owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
    A = await tenant("PT Laporan Sintetis"); B = await tenant("PT Laporan Lain");
    OWN = await person(A, "owner"); FIN = await person(A, "finance"); MGR = await person(A, "manager", A.b1); MGRB = await person(A, "manager", A.b2);
    MK = await person(A, "marketing"); FO = await person(A, "fo_cashier", A.b1); FOB = await person(A, "fo_cashier", A.b2); BC = await person(A, "bc", A.b1);
    BOWN = await person(B, "owner");
    const serum = (await as(OWN, (db) => publish(db, { kind: "product", code: "LP-SRM" }, { name: "Serum Laporan", tax_category: "non_object", tax_basis: "Barang", normal_price: 333_000 } as never, "Produk"))).itemId;
    const PH = await person(A, "pharmacist", A.b1);
    await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    // K1 facts: 333,000 cash at A, 333,000 cash at B (counter sales; product not handed → K2 stays 0)
    await pay(FO, serum, 333_000);
    await pay(FOB, serum, 333_000);
    await as(OWN, (db) => setStaffTarget(db, key(), BC.staffId, today().slice(0, 7), { closingValueTarget: 6_000_000 }));
  }, 300_000);
  afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });
  const month = () => {
    const t = today(), [y, m] = t.split("-").map(Number);
    return { from: `${t.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  };

  it("Laporan Penjualan for the owner: K1 = the cash of both branches from dashboard_kpi; K3 the sales; K2 a real Rp0 (nothing performed)", async () => {
    const r = await as(OWN, (db) => loadReport(db, "penjualan", month()));
    expect(r.kpis.map((k) => [k.id, k.metric])).toEqual([["K1", M(666_000)], ["K2", M(0)], ["K3", M(666_000)]]);
    expect(r.allForbidden).toBe(false);
  });
  it("branch scope: the owner filtered to B sees only B; a manager sees its own branch; a manager naming another branch is refused (not a value)", async () => {
    expect((await as(OWN, (db) => loadReport(db, "penjualan", { ...month(), branchId: A.b2 }))).kpis[0].metric).toEqual(M(333_000));
    expect((await as(MGR, (db) => loadReport(db, "penjualan", month()))).kpis[0].metric).toEqual(M(333_000));
    expect((await as(MGRB, (db) => loadReport(db, "penjualan", month()))).kpis[0].metric).toEqual(M(333_000));
    expect(await code(as(MGRB, (db) => loadReport(db, "penjualan", { ...month(), branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(MGR, (db) => loadReport(db, "penjualan", { ...month(), branchId: A.b2 })))).toBe("ERR_NOT_FOUND");
  });
  it("role scoping per KPI (07 Dashboards): marketing reads K13/K14 and, through the 0130 readers, K25/K26 in Laporan Marketing; Laporan Penjualan is all forbidden", async () => {
    const m = await as(MK, (db) => loadReport(db, "marketing", month()));
    expect(m.kpis.filter((k) => k.id === "K13" || k.id === "K14").every((k) => k.metric.kind !== "unavailable" || k.metric.reason === "no_data")).toBe(true);
    // no promo use and no survey in this fixture: a real 0 uses, and no data (never Rp0) for the satisfaction average / share
    expect(m.kpis.filter((k) => k.id === "K25" || k.id === "K26").map((k) => k.metric)).toEqual([C(0), NONE, NONE]);
    expect(m.kpis.some((k) => k.metric === pending)).toBe(false);
    const p = await as(MK, (db) => loadReport(db, "penjualan", month()));
    expect(p.kpis.map((k) => k.metric)).toEqual([0, 1, 2].map(() => ({ kind: "unavailable", reason: "forbidden" })));
    expect(p.allForbidden).toBe(true);
    expect(p.kpis.some((k) => k.metric.kind === "money")).toBe(false); // never Rp0 for a forbidden KPI
  });
  it("one forbidden KPI does not abort the others in the same transaction (savepoint): finance reads Laporan Staf — K15/K17 read, K19 forbidden", async () => {
    const r = await as(FIN, (db) => loadReport(db, "staf", month()));
    const by = Object.fromEntries(r.kpis.map((k) => [`${k.id}${k.label ? `:${k.label}` : ""}`, k.metric]));
    expect(by.K19).toEqual({ kind: "unavailable", reason: "forbidden" });
    expect(by.K17).toEqual(M(0));
    expect(by["K27:Dokter aktif"]).toEqual(C(0)); // the 0130 reader: finance reads K27; no examination in this fixture
    expect(r.allForbidden).toBe(false);
  });
  it("K19 from target_list for the owner (whole month); another period shape is 'Hanya per bulan penuh', not 0", async () => {
    const r = await as(OWN, (db) => loadReport(db, "staf", month()));
    expect(r.kpis.filter((k) => k.id === "K19").map((k) => k.metric)).toEqual([R(0, 6_000_000), M(0)]);
    const half = await as(OWN, (db) => loadReport(db, "staf", { from: month().from, to: `${month().from.slice(0, 8)}15` }));
    expect(half.kpis.find((k) => k.id === "K19")!.metric).toEqual({ kind: "unavailable", reason: "period_unsupported" });
    expect(show(half.kpis.find((k) => k.id === "K19")!.metric)).toBe("Hanya per bulan penuh");
  });
  it("cross-tenant: tenant B's owner reads none of A's money; a branch of A named by B is refused", async () => {
    expect((await as(BOWN, (db) => loadReport(db, "penjualan", month()))).kpis[0].metric).toEqual(M(0));
    expect(await code(as(BOWN, (db) => loadReport(db, "penjualan", { ...month(), branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
  });
  // ── slice 3 (Sol 2026-11-20, K17 preflight): a branch-scoped K17 must never present accrued + adjusted as owed. dashboard_kpi drops
  // branch-less rows when a branch is applied (0126:434), and the net actually paid sits on the payout line with no branch — so a branch
  // view of K17 cannot prove the payments. Seeded after every other K17 read in this block (it changes the tenant's K17). ──
  it("K17 with a paid branch-less payout: consolidated owed is signed accrued − paid; a branch view (explicit branch or a manager's own scope) is unavailable, never the gross accrual and never Rp0", async () => {
    const c = await owner.connect();
    try {
      await c.query("begin"); await c.query("set local session_replication_role = replica");
      const TABLES = ["commission_contributions", "commission_entitlements", "approvals", "payout_batches", "payout_batch_lines"];
      const always = (await c.query(`select tgrelid::regclass::text t, tgname from pg_trigger where tgrelid = any($1::regclass[]) and not tgisinternal and tgenabled = 'A'`, [TABLES])).rows as { t: string; tgname: string }[];
      for (const x of always) await c.query(`alter table ${x.t} disable trigger ${x.tgname}`);
      const q = (sql: string, args: unknown[]) => c.query(sql, args);
      const nurse = await person(A, "nurse", A.b1);
      const now = new Date().toISOString();
      const cc = (await q(`insert into commission_contributions (tenant_id, branch_id, staff_id, contribution_type, source_kind, source_id, invoice_line_id, rule_version_id, sale_at)
        values ($1, $2, $3, 'performer', 'treatment_execution', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $4) returning id`, [A.tenantId, A.b1, nurse.staffId, now])).rows[0].id;
      await q(`insert into commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id, accrued_at)
        values ($1, $2, $3, $4, 120000, 120000, 'execution', gen_random_uuid(), $5), ($1, $2, $3, $4, 80000, 80000, 'execution', gen_random_uuid(), $5)`, [A.tenantId, A.b1, cc, nurse.staffId, now]);
      const ap = (await q(`insert into approvals (tenant_id, type, subject_kind, subject_id, request_reason, amount_rupiah, state, requested_by, requested_as, decided_by, decided_as, decided_at)
        values ($1, 'commission_batch', 'payout_batch', gen_random_uuid(), 'Uji', 1, 'approved', $2, 'finance', $3, 'owner', $4) returning id`, [A.tenantId, FIN.staffId, OWN.staffId, now])).rows[0].id;
      const pb = (await q(`insert into payout_batches (tenant_id, period_key, period_start, period_end, closing_day, state, approval_id, submitted_by, submitted_at, paid_by, paid_at, paid_method, created_by, command_key)
        values ($1, $2, $3, $4, 'month_end', 'paid', $5, $6, $7, $6, $7, 'transfer', $6, $8) returning id`,
        [A.tenantId, today().slice(0, 7), `${month().from} 00:00+07`, `${month().to} 23:59+07`, ap, FIN.staffId, now, `pb-${key()}`])).rows[0].id;
      // the batch paid 120,000 of the nurse's commission (one 120,000 entitlement of the two is in it; the other 80,000 is still owed)
      await q(`insert into payout_batch_lines (tenant_id, batch_id, staff_id, gross, adjustments, carry_forward_in, net_payable, carry_forward_out) values ($1, $2, $3, 120000, 0, 0, 120000, 0)`,
        [A.tenantId, pb, nurse.staffId]);
      for (const x of always) await c.query(`alter table ${x.t} enable always trigger ${x.tgname}`);
      await c.query("commit");
    } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
    const k17 = (r: { kpis: { id: string; metric: Metric }[] }) => r.kpis.find((k) => k.id === "K17")!.metric;
    // the reader itself, branch-filtered: the gross accrual (the hazard this slice guards against)
    const raw = await as(OWN, (db) => db.query(`select dashboard_kpi('k17', $1, $2, $3, false) r`, [month().from, month().to, A.b1]));
    expect(Number(raw.rows[0].r.total)).toBe(200_000);
    // consolidated: owed = 200,000 accrued − 120,000 paid, signed, from the reader's own total
    expect(k17(await as(OWN, (db) => loadReport(db, "staf", month())))).toEqual(M(80_000));
    // explicit branch (owner, A): unavailable with the reason — not Rp200.000 (gross) and not Rp0
    const a = await as(OWN, (db) => loadReport(db, "staf", { ...month(), branchId: A.b1 }));
    expect(k17(a)).toEqual({ kind: "unavailable", reason: "branch_unattributed" });
    expect(show(k17(a))).toBe("Belum dapat dihitung per cabang");
    expect(a.kpis.find((k) => k.id === "K17")!.basis).toContain("Komisi dari batch lama yang sudah dibayar hanya tercatat untuk seluruh klinik");
    // implicit scope: a manager is bound to its branch by the reader even without a branch filter
    expect(k17(await as(MGR, (db) => loadReport(db, "staf", month())))).toEqual({ kind: "unavailable", reason: "branch_unattributed" });
    // a branch with no commission at all is still not provably Rp0 owed (a payment may be unattributed there too): unavailable, not Rp0
    expect(k17(await as(OWN, (db) => loadReport(db, "staf", { ...month(), branchId: A.b2 })))).toEqual({ kind: "unavailable", reason: "branch_unattributed" });
    // the rendered report: never Rp200.000 / Rp0 for a branch K17
    const out = html({ ...props([{ id: "K17", metric: k17(a), basis: "x" }]) }, { kind: "ok" });
    expect(out.split('data-kpi="K17"')[1].split("</li>")[0]).not.toMatch(/Rp/);
  });

  it("the report view renders a forbidden KPI as text, never Rp0, with its definition link", () => {
    const k: ReportKpi[] = [{ id: "K1", metric: { kind: "unavailable", reason: "forbidden" }, basis: "Cabang tempat pembayaran" }];
    const out = html(props(k), { kind: "ok" });
    expect(out).toMatch(/data-kpi="K1" data-state="unavailable"/);
    expect(out).toContain("Tidak tersedia untuk peran ini");
    expect(out.split('data-kpi="K1"')[1].split("</li>")[0]).not.toContain("Rp0");
  });
});

// ── K20–K27 readers on PostgreSQL (migration 0130; slice 4): real writers, synthetic data (MIG-2). Each reader's facts → calculator equal
// hand-worked values; roles per K, a manager's own branch, a foreign branch and another tenant are refused; K22 identity by role; K27 reads
// no SOAP column; nothing is executable by PUBLIC.
describe("report_k20 … report_k27 on PostgreSQL (0130)", () => {
  let h: Harness; let app: pg.Pool; let own: pg.Pool; let n = 0;
  type T = { tenantId: string; b1: string; b2: string };
  type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
  const WIDE = ["owner", "admin_pusat", "finance", "auditor", "marketing", "central_cs", "purchasing"];
  const key = () => crypto.randomUUID();
  const as = async <X>(p: P, fn: (db: pg.PoolClient) => Promise<X>) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
  const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : String(e)));
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  let A: T; let B: T; let OWN: P; let FIN: P; let MGR: P; let MK: P; let FO: P; let FOB: P; let BOWN: P; let DOC: P; let PH: P;
  async function tenant(name: string): Promise<T> {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
    const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
    return { tenantId, b1: await br("RP-A"), b2: await br("RP-B") };
  }
  async function person(t: T, role: Role, branch?: string): Promise<P> {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rp${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(own, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Laporan ${n}` });
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch ?? t.b1 });
    return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch ?? t.b1 };
  }
  async function patient(t: T, b: string): Promise<string> {
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Laporan Rahasia', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam',
               'Karyawan', 's1', 'kawin', $2, (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, b])).rows[0].id as string;
  }
  // a counter sale of qty × 100,000 (product, non-object: no VAT) paid in cash by fo, for a patient
  async function sale(fo: P, item: string, qty: number, pid: string | null) {
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId: pid, counter: true }));
    await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: qty }]));
    await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: qty * 100_000, cashTendered: qty * 100_000 }]));
    return invoiceId;
  }
  let P1: string; let P2: string; let item: string; let shiftA: string;

  beforeAll(async () => {
    process.env.DEPLOY_ENV = "local";
    setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
    h = await createHarness();
    app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
    own = testPool({ connectionString: h.ownerUrl(), max: 2 });
    A = await tenant("PT Laporan K Sintetis"); B = await tenant("PT Laporan K Lain");
    OWN = await person(A, "owner"); FIN = await person(A, "finance"); MGR = await person(A, "manager", A.b1); MK = await person(A, "marketing");
    FO = await person(A, "fo_cashier", A.b1); FOB = await person(A, "fo_cashier", A.b2); DOC = await person(A, "doctor", A.b1); PH = await person(A, "pharmacist", A.b1);
    const BC = await person(A, "bc", A.b1);
    BOWN = await person(B, "owner");
    // Seed one BC target for the current month so Laporan Staf renders KPI cards even on month-end (when Bulan ini is a whole calendar month).
    await as(OWN, (db) => setStaffTarget(db, key(), BC.staffId, today().slice(0, 7), { closingValueTarget: 6_000_000 }));
    item = (await as(OWN, (db) => publish(db, { kind: "product", code: "RP-SRM" }, { name: "Serum Laporan K", tax_category: "non_object", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk"))).itemId;
    await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    P1 = await patient(A, A.b1); P2 = await patient(A, A.b2);
    shiftA = (await as(FO, (db) => openShift(db, key(), { openingFloat: 0 }))).shiftId;
    // A: 300,000 (P1) + 500,000 (P1) in FO's shift; B branch: 200,000 (P2) by FOB (auto-opened shift)
    await sale(FO, item, 3, P1); await sale(FO, item, 5, P1); await sale(FOB, item, 2, P2);
    // a voided invoice (issued 900,000 for P1, unpaid, void approved by the manager): never a sale in K20, K22 or K23
    const { invoiceId: v } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: P1, counter: true }));
    await as(FO, (db) => issueKasirInvoice(db, key(), v, [{ itemId: item, quantity: 9 }]));
    const { approvalId } = await as(FO, (db) => requestVoid(db, key(), v, "Salah input item"));
    await as(MGR, (db) => decideApproval(db, approvalId, true));
    if ((await h.admin.query(`select state from invoices where id = $1`, [v])).rows[0].state !== "void") throw new Error("fixture: void not applied");
  }, 300_000);
  afterAll(async () => { setKekRingForTests(undefined); await app?.end(); await own?.end(); await h?.close(); });

  it("K20 / K23 / K22 equal hand-worked values from the real writers (no VAT on non-object products)", async () => {
    const d = today();
    // K20 all: K3 = 300,000 + 500,000 + 200,000 = 1,000,000 over 3 invoices = 333,333 (half away)
    expect(await as(OWN, (db) => read.k20(db, { from: d, to: d }))).toEqual({ k3: M(1_000_000), invoices: C(3), average: M(333_333) });
    // the manager is bound to A.b1: 800,000 / 2
    expect(await as(MGR, (db) => read.k20(db, { from: d, to: d }))).toEqual({ k3: M(800_000), invoices: C(2), average: M(400_000) });
    // K23 (Panel 2 rule: same branch + cashier, issued within [opened_at, closed_at]): FO's explicitly opened shift carries both A invoices
    // and 800,000 cash. FOB had no open shift: cash_shift_for auto-opens it AT THE PAYMENT, after the invoice was issued, so B's invoice is
    // "tanpa shift" (K3 200,000, K1 0) while its 200,000 cash sits in the auto-opened shift (K3 0). Nothing disappears: K3 and K1 both total.
    const k23 = await as(OWN, (db) => read.k23(db, { from: d, to: d }));
    expect(k23.rows.find((r) => r.shift === shiftA)).toEqual({ shift: shiftA, branch: A.b1, day: d, k3: M(800_000), k1: M(800_000) });
    expect(k23.rows.filter((r) => r.shift === null)).toEqual([{ shift: null, branch: A.b2, day: null, k3: M(200_000), k1: M(0) }]);
    expect(k23.rows.find((r) => r.branch === A.b2 && r.shift !== null)).toMatchObject({ k3: M(0), k1: M(200_000) });
    expect(k23.rows.reduce((s, r) => s + (r.k3 as { rupiah: number }).rupiah, 0)).toBe(1_000_000);
    expect(k23.rows.reduce((s, r) => s + (r.k1 as { rupiah: number }).rupiah, 0)).toBe(1_000_000);
    // K22: P1 800,000 then P2 200,000; owner sees the name, marketing only the MRN
    const o = await as(OWN, (db) => read.k22(db, { asOf: d }));
    expect(o.map((r) => [r.patient, r.ltv])).toEqual([[P1, 800_000], [P2, 200_000]]);
    expect(o[0].name).toBe("Pasien Laporan Rahasia");
    const m = await as(MK, (db) => read.k22(db, { asOf: d }));
    expect(m.map((r) => [r.patient, r.ltv, r.name])).toEqual([[P1, 800_000, null], [P2, 200_000, null]]);
    expect(m.every((r) => /^RM-/.test(r.mrn))).toBe(true);
  });

  it("K21 / K24 / K25 / K26 / K27: real empty or simple facts give no data or zero rows, never Rp0; K21 reads SET-22's default", async () => {
    const d = today();
    // no visit rows in this fixture (counter sales): K21 has no active patient → no data
    expect((await as(OWN, (db) => read.k21(db, { asOf: d }))).churn).toEqual({ kind: "unavailable", reason: "no_data" });
    expect((await as(OWN, (db) => read.k21(db, { asOf: d }))).dormantDays).toBe(90);
    expect(await as(OWN, (db) => read.k24(db, { from: d, to: d }))).toEqual({ kind: "unavailable", reason: "no_data" });
    expect((await as(MK, (db) => read.k25(db, { from: d, to: d }))).rows).toEqual([]);
    expect(await as(MK, (db) => read.k26(db, { from: d, to: d }))).toEqual({ average: { kind: "unavailable", reason: "no_data" }, low: { kind: "unavailable", reason: "no_data" }, responses: C(0) });
    expect((await as(FIN, (db) => read.k27(db, { from: d, to: d }))).rows).toEqual([]);
  });

  it("K28 / K29: check-in to first care and booked against open minutes on a past day; roles, branches and tenants as the report", async () => {
    const t = await tenant("PT Laporan Tunggu"); const o = await person(t, "owner"); const m = await person(t, "manager", t.b1); const doc = await person(t, "doctor", t.b1);
    const D1 = "2026-10-05"; // a Monday
    const at = (hm: string, b = "+07:00") => `${D1}T${hm}:00${b}`;
    const one = async (sql: string, v: unknown[]) => (await h.admin.query(sql, v)).rows[0]?.id as string;
    const svc = await one(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', 'RP-TGU', $2) returning id`, [t.tenantId, o.staffId]);
    const cv = await one(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, reason, created_by, created_as)
      values ($1, $2, 1, 'active', 'Layanan Tunggu', 'exempt_medical', 'Jasa medis', 100000, 'Layanan baru', $3, 'owner') returning id`, [t.tenantId, svc, o.staffId]);
    await h.admin.query(`insert into branch_hours (tenant_id, branch_id, weekday, opens, closes) values ($1, $2, 1, '09:00', '12:00'), ($1, $2, 1, '13:00', '18:00')`, [t.tenantId, t.b1]);
    const room = await one(`insert into rooms (tenant_id, branch_id, name, kind, created_at) values ($1, $2, 'Ruang Uji', 'treatment', '2026-09-01') returning id`, [t.tenantId, t.b1]);
    const late = await one(`insert into rooms (tenant_id, branch_id, name, kind, created_at) values ($1, $2, 'Ruang Baru', 'treatment', '2026-10-06T00:00:00+07:00') returning id`, [t.tenantId, t.b1]);
    const dev = await one(`insert into branch_devices (tenant_id, branch_id, device_type, label, created_at) values ($1, $2, 'laser', 'Laser Uji', '2026-09-01') returning id`, [t.tenantId, t.b1]);
    await seedRaw(["branch_closures", "appointments", "resource_reservations", "visits", "examinations"], async () => {
      await h.admin.query(`insert into branch_closures (tenant_id, branch_id, closed_on, from_time, until_time, reason, created_by) values ($1, $2, $3, '11:00', '14:00', 'Listrik padam', $4)`, [t.tenantId, t.b1, D1, o.staffId]);
      const ap = async (state: string, from: string, to: string) => one(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, state_reason, state_changed_at, state_changed_by, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8 = 'cancelled' then 'Batal uji' end, case when $8 <> 'booked' then now() end, case when $8 <> 'booked' then $5::uuid end, 'staff', $5, 'owner') returning id`, [t.tenantId, t.b1, await patient(t, t.b1), cv, doc.staffId, at(from), at(to), state]);
      const hold = (a: string, kind: string, id: string, from: string, to: string, active: boolean) =>
        h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at, active) values ($1, $2, $3, $4, $5, $6, $7, $8)`, [t.tenantId, t.b1, a, kind, id, at(from), at(to), active]);
      const done = await ap("arrived", "09:00", "10:00"); // a finished visit: released when it closed, still counted
      await hold(done, "room", room, "09:00", "10:00", false); await hold(done, "device", dev, "09:00", "10:00", false);
      const moved = await ap("arrived", "10:00", "10:30"); // came late: the first interval was given up, the second one counts
      await hold(moved, "room", room, "10:00", "10:30", false); await hold(moved, "room", room, "10:30", "11:00", false);
      const booked = await ap("booked", "14:00", "14:45"); await hold(booked, "room", room, "14:00", "14:45", true);
      const freed = await ap("booked", "15:00", "15:30"); await hold(freed, "room", room, "15:00", "15:30", false); // the place was given away
      const off = await ap("cancelled", "16:00", "17:00"); await hold(off, "room", room, "16:00", "17:00", false);
      const none = await ap("no_show", "17:00", "18:00"); await hold(none, "room", room, "17:00", "18:00", false);
      for (const [hm, care] of [["09:00", "09:20"], ["09:30", "10:10"], ["10:00", null]] as const) {
        const pid = await patient(t, t.b1);
        const v = await one(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_at, checked_in_by) values ($1, $2, $3, 'walk_in', $4, $5) returning id`, [t.tenantId, t.b1, pid, at(hm), o.staffId]);
        if (care) await h.admin.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, state, author_id, created_at) values ($1, $2, $3, $4, 'draft', $5, $6)`, [t.tenantId, t.b1, v, pid, doc.staffId, at(care)]);
      }
    });
    const q = { from: D1, to: D1 };
    expect(await as(o, (db) => read.k28(db, q))).toEqual({ wait: D(30 * 60), cared: 2, visits: 3 }); // 20 and 40 minutes
    expect(await as(m, (db) => read.k28(db, { from: "2026-10-06", to: "2026-10-07" }))).toMatchObject({ visits: 0 });
    // open: 09–12 and 13–18 less 11–14 = 2 h + 4 h = 360; booked: 60 + 30 + 45
    const use = await as(m, (db) => read.k29(db, q));
    expect(use.rows.map((r) => [r.id, r.booked, r.open]).sort()).toEqual([[room, 135, 360], [late, 0, 0], [dev, 60, 360]].sort());
    expect([use.rooms, use.devices]).toEqual([R(135, 360), R(60, 360)]);
    const readers = { k28: (db: pg.PoolClient, x: Parameters<typeof read.k28>[1]): Promise<unknown> => read.k28(db, x), k29: (db: pg.PoolClient, x: Parameters<typeof read.k29>[1]): Promise<unknown> => read.k29(db, x) };
    for (const k of ["k28", "k29"] as const) {
      expect(await code(as(m, (db) => readers[k](db, { ...q, branchId: t.b2 }))), k).toMatch(/^ERR_NOT_FOUND/);
      expect(await code(as(OWN, (db) => readers[k](db, { ...q, branchId: t.b1 }))), k).toMatch(/^ERR_NOT_FOUND/); // another clinic's branch
      expect(await code(as(doc, (db) => readers[k](db, q))), k).toMatch(/^ERR_FORBIDDEN/);
      expect(await code(as(o, (db) => readers[k](db, { from: "2026-10-02", to: "2026-10-01" }))), k).toMatch(/^ERR_INVALID_INPUT/);
    }
    expect(JSON.stringify(await as(OWN, (db) => read.k29(db, q)))).not.toContain(room);
    expect((await as(OWN, (db) => read.k28(db, q))).visits).toBe(0);
  });

  // ── R3 161ff9b9 regressions (synthetic, a separate tenant with fixed historical days; raw rows with the named triggers paused, the
  // dashboards.test.ts seedRaw pattern, because the writers cannot backdate) ──
  async function seedRaw(tables: string[], fn: () => Promise<void>) {
    const off: [string, string][] = [];
    for (const tb of tables) for (const r of (await h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`, [tb])).rows) off.push([tb, r.tgname]);
    for (const [tb, tg] of off) await h.admin.query(`alter table ${tb} disable trigger ${tg}`);
    try { await fn(); } finally { for (const [tb, tg] of off) await h.admin.query(`alter table ${tb} enable always trigger ${tg}`); }
  }
  const at = (local: string) => `${local}+07`; // Asia/Jakarta
  type W = { t: T; own: P; fo: P; pid: string; svcV: string };
  let W1: W;
  async function world(): Promise<W> {
    if (W1) return W1;
    const t = await tenant("PT Laporan Shift Sintetis");
    const own = await person(t, "owner"); const fo = await person(t, "fo_cashier", t.b1);
    const pid = await patient(t, t.b1);
    const svc = (await h.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', 'RP-SVC', $2) returning id`, [t.tenantId, own.staffId])).rows[0].id as string;
    const svcV = (await h.admin.query(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, reason, created_by, created_as)
      values ($1, $2, 1, 'active', 'Layanan Laporan', 'exempt_medical', 'Jasa medis', 500000, 'Layanan baru', $3, 'owner') returning id`, [t.tenantId, svc, own.staffId])).rows[0].id as string;
    W1 = { t, own, fo, pid, svcV };
    return W1;
  }
  // an issued invoice of one exempt line (no VAT) by the cashier at `issued`, optionally paid in cash at `paid` in `shift`
  async function soldAt(w: W, amount: number, issued: string, paid: string | null, shift: string | null) {
    let inv = "";
    await seedRaw(["invoices", "invoice_lines", "receipts", "payments", "payment_allocations"], async () => {
      inv = (await h.admin.query(`insert into invoices (tenant_id, branch_id, sold_branch_id, patient_id, number, state, counter, is_pkp_at_issue, issued_at, issued_by, issued_as, command_key, created_by, created_as)
        values ($1, $2, $2, $3, $4, 'issued', true, false, $5, $6, 'fo_cashier', $7, $6, 'fo_cashier') returning id`,
        [w.t.tenantId, w.t.b1, w.pid, `RS-${key().slice(0, 8)}`, at(issued), w.fo.staffId, `rs-${key()}`])).rows[0].id;
      const line = (await h.admin.query(`insert into invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, line_total, tax_category, tax_basis, vat_base, vat_amount)
        select $1, $2, $3, v.item_id, v.id, 1, $5, $5, 'exempt_medical', 'Jasa medis', $5, 0 from catalog_versions v where v.id = $4 returning id`, [w.t.tenantId, w.t.b1, inv, w.svcV, amount])).rows[0].id;
      if (paid) {
        const rc = (await h.admin.query(`insert into receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, command_key, issued_by, issued_as, issued_at)
          values ($1, $2, $3, $4, $5, 'Kuitansi sintetis', '80mm', $6, $7, 'fo_cashier', $8) returning id`, [w.t.tenantId, w.t.b1, inv, `RK-${key().slice(0, 8)}`, amount, `rk-${key()}`, w.fo.staffId, at(paid)])).rows[0].id;
        const pay = (await h.admin.query(`insert into payments (tenant_id, branch_id, receipt_id, seq, invoice_id, method, amount, cash_tendered, change_given, environment, received_by, received_as, received_at, shift_id)
          values ($1, $2, $3, 1, $4, 'cash', $5, $5, 0, 'local', $6, 'fo_cashier', $7, $8) returning id`, [w.t.tenantId, w.t.b1, rc, inv, amount, w.fo.staffId, at(paid), shift])).rows[0].id;
        await h.admin.query(`insert into payment_allocations (tenant_id, branch_id, payment_id, invoice_line_id, amount, method, environment, is_simulated, created_at)
          values ($1, $2, $3, $4, $5, 'cash', 'local', false, $6)`, [w.t.tenantId, w.t.b1, pay, line, amount, at(paid)]);
      }
    });
    return inv;
  }
  async function shiftAt(w: W, opened: string, closed: string | null) {
    let id = "";
    await seedRaw(["cash_shifts"], async () => {
      id = (await h.admin.query(`insert into cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, closed_at, settled_at)
        values ($1, $2, $3, 'fo_cashier', $4, 0, false, $5, $3, 'fo_cashier', $6, $7, $7) returning id`,
        [w.t.tenantId, w.t.b1, w.fo.staffId, closed ? "closed" : "open", `sh-${key()}`, at(opened), closed ? at(closed) : null])).rows[0].id;
    });
    return id;
  }

  it("R3 161ff9b9 F1: K23 keeps an earlier-opened (overnight) shift's in-period activity exactly once; a genuine pre-shift invoice stays Tanpa shift", async () => {
    const w = await world();
    // shift opened 2026-09-30 22:00, closed 2026-10-01 06:00; the cashier sells at 2026-10-01 01:00 (paid at once in that shift)
    const night = await shiftAt(w, "2026-09-30 22:00", "2026-10-01 06:00");
    await soldAt(w, 250_000, "2026-10-01 01:00", "2026-10-01 01:05", night);
    // a sale issued 2026-10-01 07:00 before the next shift opened (08:00); its payment at 08:10 lands in that shift
    const day = await shiftAt(w, "2026-10-01 08:00", "2026-10-01 16:00");
    await soldAt(w, 120_000, "2026-10-01 07:00", "2026-10-01 08:10", day);
    const r = await as(w.own, (db) => read.k23(db, { from: "2026-10-01", to: "2026-10-01" }));
    expect(r.rows).toEqual([
      { shift: night, branch: w.t.b1, day: "2026-09-30", k3: M(250_000), k1: M(250_000) }, // opened the day before, active in the period: kept once
      { shift: day, branch: w.t.b1, day: "2026-10-01", k3: M(0), k1: M(120_000) },
      { shift: null, branch: w.t.b1, day: null, k3: M(120_000), k1: M(0) },          // the kept rule: pre-shift invoice is Tanpa shift
    ]);
    // the previous day sees the overnight shift with nothing in it (its activity is on 2026-10-01), never the October sale
    const prev = await as(w.own, (db) => read.k23(db, { from: "2026-09-30", to: "2026-09-30" }));
    expect(prev.rows).toEqual([{ shift: night, branch: w.t.b1, day: "2026-09-30", k3: M(0), k1: M(0) }]);
    // a two-day period lists each shift once
    const both = await as(w.own, (db) => read.k23(db, { from: "2026-09-30", to: "2026-10-01" }));
    expect(both.rows.filter((x) => x.shift === night)).toHaveLength(1);
  });

  it("R3 161ff9b9 F2: a booking-DP cash refund paid in a shift reduces that shift's K1, and K23's K1 total equals dashboard_kpi K1", async () => {
    const w = await world();
    const sh = await shiftAt(w, "2026-10-02 08:00", "2026-10-02 16:00");
    await soldAt(w, 400_000, "2026-10-02 09:00", "2026-10-02 09:05", sh);
    // a DP of 150,000 taken earlier (no shift: received before), refunded in cash in this shift at 10:00 (stamped shift, as booking_deposits_shift)
    await seedRaw(["appointments", "receipts", "payments", "booking_deposits"], async () => {
      const ap = (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, state_reason, state_changed_at, state_changed_by, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, $6, $7, 'cancelled', 'Dibatalkan klinik', $8, $5, 'phone', $5, 'fo_cashier') returning id`,
        [w.t.tenantId, w.t.b1, w.pid, w.svcV, w.fo.staffId, at("2026-10-05 10:00"), at("2026-10-05 10:30"), at("2026-10-02 10:00")])).rows[0].id;
      const rc = (await h.admin.query(`insert into receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, command_key, issued_by, issued_as, issued_at)
        values ($1, $2, null, $3, 150000, 'Kuitansi DP', '80mm', $4, $5, 'fo_cashier', $6) returning id`, [w.t.tenantId, w.t.b1, `RD-${key().slice(0, 8)}`, `rd-${key()}`, w.fo.staffId, at("2026-09-25 10:00")])).rows[0].id;
      await h.admin.query(`insert into booking_deposits (tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category, is_pkp_at_receipt,
               vat_base, vat_amount, cutoff_hours, state, decision_code, refund_method, decided_by, decided_as, decided_at, command_key, received_by, received_as, received_at, shift_id)
        values ($1, $2, $3, $4, $5, $6, 'cash', 150000, 'exempt_medical', false, 150000, 0, 24, 'refunded', 'refund_clinic', 'cash', $7, 'fo_cashier', $8, $9, $7, 'fo_cashier', $10, $11)`,
        [w.t.tenantId, w.t.b1, ap, w.pid, w.svcV, rc, w.fo.staffId, at("2026-10-02 10:00"), `dp-${key()}`, at("2026-09-25 10:00"), sh]);
    });
    const r = await as(w.own, (db) => read.k23(db, { from: "2026-10-02", to: "2026-10-02" }));
    expect(r.rows).toEqual([{ shift: sh, branch: w.t.b1, day: "2026-10-02", k3: M(400_000), k1: M(250_000) }]); // 400,000 − 150,000 DP refunded in cash
    const k1 = await as(w.own, (db) => kpi(db, { kpi: "k1", from: "2026-10-02", to: "2026-10-02" }));
    expect(r.rows.reduce((x, y) => x + (y.k1 as { rupiah: number }).rupiah, 0)).toBe(Number(k1.total));
  });

  it("R3 161ff9b9 F3: K21 resolves SET-22 at the end of the as-of LOCAL day — a version effective at the next local midnight is excluded — whatever the session timezone", async () => {
    const w = await world();
    // tidak_datang = 30 effective exactly at 2026-10-02 00:00 WIB (the start of the next local day); one visit 2026-08-31 (31 days before 10-01)
    await seedRaw(["setting_versions", "visits"], async () => {
      await h.admin.query(`insert into setting_versions (tenant_id, branch_id, key, value, effective_from, state, changed_by, changed_as, changed_name, reason)
        values ($1, null, 'SET-22', '{"kunjungan_kedua": 30, "tidak_datang": 30}'::jsonb, $2, 'active', $3, 'owner', 'Pemilik', 'Uji batas hari')`, [w.t.tenantId, at("2026-10-02 00:00"), w.own.staffId]);
      await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, $5)`,
        [w.t.tenantId, w.t.b1, w.pid, w.fo.staffId, at("2026-08-31 10:00")]);
    });
    for (const tz of ["UTC", "Pacific/Kiritimati", "America/Los_Angeles", "Asia/Jakarta"]) {
      const r = await as(w.own, async (db) => { await db.query(`select set_config('timezone', $1, true)`, [tz]); return read.k21(db, { asOf: "2026-10-01" }); });
      expect([r.dormantDays, r.churn], tz).toEqual([90, R(0, 1)]); // 2026-10-01: the 30-day version is not yet in force → 90 days, active
      const n = await as(w.own, async (db) => { await db.query(`select set_config('timezone', $1, true)`, [tz]); return read.k21(db, { asOf: "2026-10-02" }); });
      expect([n.dormantDays, n.churn], tz).toEqual([30, R(1, 1)]); // 2026-10-02: in force → 30 days, the 2026-08-31 visit is dormant
    }
  });

  // ── report page-data core (src/app/(app)/laporan/_components/load.ts): the loader the parked /laporan/* pages will call ──
  it("page core: Laporan Operasional for the manager shows K20 (bound to its branch), the K23 shift table and K24; filters and chips keep the period", async () => {
    const d = today();
    const pg1 = await as(MGR, (db) => reportIn(db, "operasional", "manager", { dari: d, sampai: d }, new Date()));
    if (pg1.kind !== "ok") throw new Error(pg1.kind);
    expect(pg1.state).toEqual({ kind: "ok" });
    expect(pg1.props.title).toBe("Laporan Operasional");
    expect(pg1.props.kpis.find((k) => k.id === "K20")!.metric).toEqual(M(400_000)); // 800,000 / 2 at the manager's branch
    expect(pg1.props.kpis.find((k) => k.id === "K24")!.metric).toEqual(NONE);
    expect(pg1.props.table?.caption).toBe("Penjualan dan uang masuk per shift");
    expect(pg1.props.table?.rows.reduce((x, y) => x + ((y.k3 as { rupiah: number }).rupiah ?? 0), 0)).toBe(800_000);
    expect(pg1.props.filter.branches).toBeUndefined(); // a branch role has no branch menu
    expect(pg1.props.filter).toMatchObject({ path: "/laporan/operasional", from: d, to: d, max: d, keep: { dari: d, sampai: d } });
    const last = await as(MGR, (db) => reportIn(db, "operasional", "manager", { periode: "bulan-lalu" }, new Date()));
    expect(last.kind === "ok" && last.props.filter.keep).toEqual({ periode: "bulan-lalu" }); // another branch keeps the period
  });
  it("page core (AU-people-settings-36): a long shift list comes 25 to a page, the chosen page kept inside the list; the order counts for the whole list", async () => {
    const d = today();
    const long = (q: Record<string, string>) => as(MGR, (db) => reportIn({ query: async (sql: string, args?: unknown[]) => {
      const r = await db.query(sql, args);
      if (!/report_k23/.test(sql)) return r;
      const v = (r.rows[0] as { r: { shifts: Record<string, unknown>[] } }).r;
      const one = v.shifts[0];
      return { rows: [{ r: { ...v, shifts: [...v.shifts, ...Array.from({ length: 60 - v.shifts.length }, (_, i) => ({ ...one, id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` }))] } }] };
    } } as unknown as typeof db, "operasional", "manager", { dari: d, sampai: d, ...q }, new Date()));
    const at = async (q: Record<string, string>) => { const r = await long(q); if (r.kind !== "ok" || r.state.kind !== "ok") throw new Error(JSON.stringify(r)); return r.props.table!; };
    const [first, last, beyond, odd] = [await at({}), await at({ hal: "3" }), await at({ hal: "99" }), await at({ hal: "-1" })];
    expect([first.rows.length, last.rows.length]).toEqual([25, 10]);
    expect(first.pages).toMatchObject({ total: 60, current: 1, count: 3 });
    expect(first.pages!.href(2)).toBe(`/laporan/operasional?dari=${d}&sampai=${d}&hal=2`);
    expect([beyond.pages!.current, odd.pages!.current]).toEqual([3, 1]);
    const top = await at({ urut: "utama.k3.turun" });
    expect(top.rows[0].k3).toEqual(M(800_000)); // the one shift with money comes first of all sixty
    expect(top.pages!.href(2)).toContain("urut=utama.k3.turun");
  });
  it("page core (A-staff-1): the table under the main one has 25 rows a page of its own, page 2 keeps the period and the branch, and the file has every row of both", async () => {
    const d = today();
    const stood = (db: pg.ClientBase) => ({ query: async (sql: string, args?: unknown[]) => {
      const r = await db.query(sql, args);
      if (/report_k23/.test(sql)) { const v = (r.rows[0] as { r: { shifts: Record<string, unknown>[] } }).r; return { rows: [{ r: { ...v, shifts: Array.from({ length: 60 }, (_, i) => ({ ...v.shifts[0], id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` })) } }] }; }
      if (/report_k29/.test(sql)) return { rows: [{ r: { resources: Array.from({ length: 40 }, (_, i) => ({ kind: "room", id: `r${i}`, branch_id: A.b1, label: `Ruang Uji ${i}`, device_type: null, booked: 10, open: 100 })) } }] };
      return r;
    } }) as unknown as pg.ClientBase;
    const q = { dari: d, sampai: d, cabang: A.b1 };
    const at = async (o: Record<string, string> = {}) => { const r = await as(OWN, (db) => reportIn(stood(db), "operasional", "owner", { ...q, ...o }, new Date())); if (r.kind !== "ok") throw new Error(r.kind); return r.props; };
    const rooms = (p: Awaited<ReturnType<typeof at>>) => p.more!.find((t) => t.caption.startsWith("Pemakaian ruang"))!;
    const one = await at(), next = rooms(one).pages!.href(2);
    expect([rooms(one).rows.length, rooms(one).pages!.total, rooms(one).pages!.count]).toEqual([25, 40, 2]);
    const [path, hash] = next.split("#"), to = Object.fromEntries(new URLSearchParams(path.split("?")[1]));
    expect(to).toEqual({ ...q, lembar: `${hash}.2` });
    const two = await at(to);
    expect([rooms(two).rows.length, two.table!.rows.length]).toEqual([15, 25]); // the main table stays on its page
    expect(two.kpis).toEqual(one.kpis);
    const file = await as(OWN, (db) => exportIn(stood(db), "operasional", "owner", { ...q, ...to, hal: "2" }));
    if (file.kind !== "csv") throw new Error(file.kind);
    expect(file.body.match(/Ruang Uji \d+/g)).toHaveLength(40);
    const shifts = file.body.split("Penjualan dan uang masuk per shift")[1].split("\r\n").slice(2);
    expect(shifts.findIndex((l) => l === "" || !/^"[^"]*","[^"]*","-?\d+","-?\d+"$/.test(l))).toBeGreaterThanOrEqual(60);
  });
  it("page core (AU-people-settings-36): the manager's Laporan Staf has no commission card, which has no branch; the owner's keeps it", async () => {
    const cards = async (p: P, role: "manager" | "owner") => { const r = await as(p, (db) => reportIn(db, "staf", role, { periode: "bulan-ini" }, new Date())); if (r.kind !== "ok") throw new Error(r.kind); return r.props.kpis.map((k) => k.id); };
    expect(await cards(OWN, "owner")).toContain("K17");
    const mgr = await cards(MGR, "manager");
    expect(mgr).not.toContain("K17");
    expect(mgr.length).toBeGreaterThan(0);
  });
  it("page core: Laporan Pasien for marketing lists K22 by MRN only and K10/K11/K21 as not for this role; the owner sees names; the branch menu for tenant-wide roles", async () => {
    const d = today();
    const mk = await as(MK, (db) => reportIn(db, "pasien", "marketing", { dari: d, sampai: d }, new Date()));
    if (mk.kind !== "ok") throw new Error(mk.kind);
    expect(mk.props.table?.columns.map((c) => c.id)).toEqual(["mrn", "ltv"]);
    expect(mk.props.table?.rows.every((x) => !("name" in x))).toBe(true); // never filled in when the reader withheld the name
    expect(JSON.stringify(mk.props)).not.toContain("Pasien Laporan Rahasia");
    expect(mk.props.kpis.filter((k) => ["K10", "K11", "K21"].includes(k.id)).every((k) => k.metric.kind === "unavailable" && k.metric.reason === "forbidden")).toBe(true);
    expect(mk.props.filter.branches?.map((c) => c.name)).toEqual(["RP-A", "RP-B"]);
    const ow = await as(OWN, (db) => reportIn(db, "pasien", "owner", { dari: d, sampai: d }, new Date()));
    if (ow.kind !== "ok") throw new Error(ow.kind);
    expect(ow.props.table?.columns.map((c) => c.id)).toEqual(["mrn", "name", "ltv"]);
    expect(ow.props.table?.rows[0]).toMatchObject({ name: "Pasien Laporan Rahasia", ltv: M(800_000) });
    // K21 / K22 are "as of" the period's LAST day (the basis names it)
    const dayName = reportPeriod({ from: d, to: d });
    expect(ow.props.kpis.find((k) => k.id === "K21")!.basis).toContain(`per ${dayName}`);
    const range = await as(OWN, (db) => reportIn(db, "pasien", "owner", { dari: "2026-01-01", sampai: d }, new Date()));
    if (range.kind !== "ok") throw new Error(range.kind);
    expect(range.props.kpis.find((k) => k.id === "K21")!.basis).toContain(`per ${dayName}`);
    expect(range.props.table!.note!).toContain(`sampai ${dayName}`);
  });
  it("page core: a foreign branch is not found (TEN-1); a reader fault is the error state with a period-keeping retry link, never an empty report", async () => {
    const d = today();
    expect(await as(BOWN, (db) => reportIn(db, "penjualan", "owner", { cabang: A.b1 }, new Date()))).toEqual({ kind: "not-found" });
    expect(await as(MGR, (db) => reportIn(db, "operasional", "manager", { cabang: A.b2 }, new Date()))).toEqual({ kind: "not-found" });
    await as(OWN, async (db) => {
      const faulty = { query: (sql: string, args?: unknown[]) => (/report_k20/.test(sql) ? Promise.resolve({ rows: [{ r: { from: "x" } }] }) : db.query(sql, args)) } as unknown as typeof db;
      const err = console.error; console.error = () => {};
      let r;
      try { r = await reportIn(faulty, "operasional", "owner", { dari: d, sampai: d }, new Date()); } finally { console.error = err; }
      expect(r).toMatchObject({ kind: "ok", state: { kind: "error", retryHref: `/laporan/operasional?dari=${d}&sampai=${d}` } });
      expect((await db.query(`select 1 as ok`)).rows[0].ok).toBe(1); // the savepoint kept the transaction usable
      // a database statement fault OUTSIDE the per-KPI savepoint (loadReport's branch-name query before the K20–K27 reads): only the page's
      // own savepoint can roll it back, so the transaction stays usable
      const broken = { query: (sql: string, args?: unknown[]) => db.query(/^select id, name from branches$/.test(sql) ? "select 1 / 0 as r" : sql, /^select id, name from branches$/.test(sql) ? [] : args) } as unknown as typeof db;
      console.error = () => {};
      try { expect(await reportIn(broken, "operasional", "owner", { dari: d, sampai: d }, new Date())).toMatchObject({ kind: "ok", state: { kind: "error" } }); }
      finally { console.error = err; }
      expect((await db.query(`select 1 as ok`)).rows[0].ok).toBe(1);
    });
  });
  it("wiring: every K20–K27 reader is asked with the page's period and branch filter (K21 / K22 as of the last day)", async () => {
    const seen: { sql: string; args: unknown[] }[] = [];
    const spy = { query: async (sql: string, args: unknown[] = []) => { seen.push({ sql, args }); return { rows: [{ r: null }] }; } } as unknown as pg.PoolClient;
    for (const id of ["K20", "K21", "K22", "K23", "K24", "K25", "K26", "K27"] as const) {
      seen.length = 0;
      await readKpi(spy, id, { from: "2026-10-01", to: "2026-10-31", branchId: A.b1 }, new Map()).catch(() => undefined); // null payload: decode refuses after the call
      const c = seen.find((x) => /report_k2\d/.test(x.sql))!;
      expect(c.args, id).toEqual(id === "K21" ? ["2026-10-31", A.b1] : id === "K22" ? ["2026-10-31", A.b1, 10] : ["2026-10-01", "2026-10-31", A.b1]);
    }
  });
  it("R3 7ea04efd: K23's header is \"Jumlah shift\" and counts every shift row, an idle one included (opened in the period, no transaction)", async () => {
    const w = await world(); // the separate shift tenant: 2026-10-03 has one idle shift and nothing else
    const idle = await shiftAt(w, "2026-10-03 08:00", "2026-10-03 16:00");
    const r = await as(w.own, (db) => readKpi(db, "K23", { from: "2026-10-03", to: "2026-10-03" }, new Map([[w.t.b1, "Cabang A"]])));
    expect(r.kpis).toEqual([{ id: "K23", label: "Jumlah shift", metric: C(1), basis: expect.any(String) }]);
    expect(r.table?.rows).toEqual([{ shift: "3 Okt 2026", branch: "Cabang A", k3: M(0), k1: M(0) }]);
    expect(idle).toBeTruthy();
  });
  it("R3 7ea04efd: a failure of the page's initial branch lookup is the sanitized error state with a period- and branch-keeping retry; the transaction stays usable", async () => {
    await as(OWN, async (db) => {
      const broken = { query: (sql: string, args?: unknown[]) => db.query(/order by created_at, id$/.test(sql) ? "select 1 / 0 as r" : sql, /order by created_at, id$/.test(sql) ? [] : args) } as unknown as typeof db;
      const logged: unknown[] = [];
      const err = console.error; console.error = (...a: unknown[]) => { logged.push(a); };
      let r;
      try { r = await reportIn(broken, "penjualan", "owner", { dari: "2026-10-01", sampai: "2026-10-31", cabang: A.b1 }, new Date()); } finally { console.error = err; }
      expect(r).toMatchObject({ kind: "ok", state: { kind: "error", retryHref: `/laporan/penjualan?dari=2026-10-01&sampai=2026-10-31&cabang=${A.b1}` },
        props: { title: "Laporan Penjualan & Uang", period: { label: "1 Okt 2026 – 31 Okt 2026" }, kpis: [] } });
      expect(JSON.stringify(logged).replace(/"tenant":"[^"]+"/g, "")).not.toMatch(/division|RP-A|Rp|[0-9a-f]{8}-[0-9a-f]{4}-/i); // the error class and report id only
      expect((await db.query(`select 1 as ok`)).rows[0].ok).toBe(1);
    });
    // scope unchanged: a foreign branch is still not found
    expect(await as(BOWN, (db) => reportIn(db, "penjualan", "owner", { cabang: A.b1 }, new Date()))).toEqual({ kind: "not-found" });
  });
  it("page gate (data.ts): a role outside the report's nav row is refused before any read; a listed role reaches the core", async () => {
    const ctx = async (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
    gate.pool = app;
    gate.rc = { kind: "ok", active: { context: await ctx(FIN) } }; // finance is not in Laporan Operasional's row (M)
    expect(await loadReportPage("operasional", {})).toEqual({ kind: "forbidden" });
    gate.rc = { kind: "ok", active: { context: await ctx(MK) } }; // marketing is in Laporan Pasien's row (O MK)
    expect(await loadReportPage("pasien", {})).toMatchObject({ kind: "ok", props: { title: "Laporan Pasien" } });
    gate.rc = { kind: "redirect", to: "/masuk" };
    expect(await loadReportPage("pasien", {})).toEqual({ kind: "redirect", to: "/masuk" });
    gate.rc = { kind: "blocked", accountId: "x" };
    expect(await loadReportPage("pasien", {})).toEqual({ kind: "forbidden" });
  });
  it("page core: an all-forbidden report is the permission state; the page roles are the nav rows (no new authority)", async () => {
    const r = await as(MK, (db) => reportIn(db, "penjualan", "marketing", {}, new Date()));
    expect(r).toMatchObject({ kind: "ok", state: { kind: "permission" } });
    expect(Object.fromEntries(REPORT_IDS.map((id) => [id, [...readersOf(id)]]))).toEqual({
      penjualan: ["owner", "finance", "manager"], perawatan: ["owner", "finance", "manager"], pasien: ["owner", "marketing"], staf: ["owner", "manager"],
      operasional: ["owner", "manager"], stok: ["owner", "finance", "pharmacist", "purchasing", "auditor"], marketing: ["owner", "marketing", "central_cs"], // HYG-AUDIT-30
    });
  });

  // ── T-116 route mounts on the REAL readers: the page bodies the routes run (reportBody / kamusBody), as each role, through the same gate and loader the requests use ──
  const bodyAs = async (p: P, run: () => Promise<unknown>) => {
    gate.pool = app;
    gate.rc = { kind: "ok", active: { context: await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }) } };
    return run();
  };
  const page = async (p: P, id: ReportId, q: Record<string, string> = {}) => renderToStaticMarkup(await bodyAs(p, () => reportBody(id, Promise.resolve(q))) as never);
  const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  it("Scenario PR-95 through the mounted pages: owner → Laporan Pasien → 'Definisi Pasien tidak kembali' → the Kamus KPI page shows entry k21, which links back to Laporan Pasien", async () => {
    const d = today();
    const pasien = await page(OWN, "pasien", { dari: d, sampai: d });
    const link = pasien.match(/href="([^"]+)"[^>]*aria-label="Definisi Pasien tidak kembali"|aria-label="Definisi Pasien tidak kembali"[^>]*href="([^"]+)"/);
    expect(link?.[1] ?? link?.[2]).toBe("/laporan/kamus-kpi#k21");
    const kamus = renderToStaticMarkup(await bodyAs(OWN, () => kamusBody(Promise.resolve({}))) as never);
    const entry = kamus.split('id="k21"')[1].split("</article>")[0];
    expect(entry).toContain("Pasien tidak kembali");
    expect(entry).toContain(BY_ID.get("K21")!.definition.replaceAll('"', "&quot;"));
    expect(entry).toContain('href="/laporan/pasien"'); // the dictionary names the report that uses it
  });
  it("Laporan Penjualan body for the owner: K1 and K3 are the fixture's Rp1.000.000 with a definition link per KPI, one period and branch toolbar, the Unduh link (Owner, HYG-AUDIT-22); a branch role sees no branch menu and no Unduh", async () => {
    const out = await page(OWN, "penjualan");
    expect([...out.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1])).toEqual(["K1", "K2", "K3"]);
    for (const k of ["K1", "K3"]) expect(text(out.split(`data-kpi="${k}"`)[1].split("</li>")[0]), k).toContain("Rp1.000.000");
    for (const k of ["K1", "K2", "K3"]) expect(out).toContain(`href="/laporan/kamus-kpi#${k.toLowerCase()}"`);
    expect(out.match(/<form /g)).toHaveLength(1); // one period control
    expect(out).toContain('data-slot="date-range-trigger"');
    expect(out).toContain('data-slot="branch-select"'); // tenant-wide role: Semua Cabang + each branch
    expect(out).toContain('href="/laporan/unduh/penjualan"');
    expect(out).not.toMatch(/\/ekspor/);
    const mgr = await page(MGR, "operasional");
    expect(mgr).toContain("Laporan Operasional");
    expect(mgr).not.toMatch(/Unduh/);
    expect(mgr).not.toContain('data-slot="branch-select"'); // a branch role has its own branch only
  });
  const NEEDS_FACTS = new Set<ReportId>(["perawatan", "stok", "marketing"]); // pages that are the honest EMPTY state until their own fact exists (reportState: every KPI a real zero or "no data")
  it("a mounted page names every KPI of its report, for the first role of its nav row: nothing silently missing", async () => {
    // the first role of each report's nav row (O F M · O M · O MK · O M · M · PH PU AU · MK CS): the pharmacist reads Laporan Stok, the manager Laporan Operasional, marketing its own
    const first: Record<string, P> = { penjualan: OWN, perawatan: OWN, pasien: OWN, staf: OWN, operasional: MGR, stok: PH, marketing: MK };
    for (const id of MOUNTED) {
      if (NEEDS_FACTS.has(id)) continue; // K7 needs a DELIVERED product, K18 an item below its minimum, K13 a lead: this clinic has none of them (those pages are the empty state here); a test below seeds real facts for each, in a clinic of its own
      const out = await page(first[id], id);
      const seen = new Set([...out.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1]));
      for (const k of REPORTS[id].kpis) expect(k === "K22" ? out.includes("Pasien teratas") : seen.has(k), `${id} ${k}`).toBe(true); // K22 is a list, never one figure
      expect(out, id).toContain("<h1");
      expect((out.match(/<main/g) ?? []).length, id).toBe(1); // a page owns one <main>
    }
  });
  it("Laporan Perawatan through the page body with a real DELIVERED product sale (a clinic of its own, so the fixture totals above stay put): K7 = price − moving-average cost, with its definition link; the page is no longer the empty state", async () => {
    const t = await tenant("PT Laporan Perawatan Sintetis");
    const owner = await person(t, "owner"); const phm = await person(t, "pharmacist", t.b1); const fo = await person(t, "fo_cashier", t.b1);
    const price = 150_000; const cost = 55_000;
    const catalog = (await as(owner, (db) => publish(db, { kind: "product", code: "RP-DLV" }, { name: "Produk Diserahkan Laporan", tax_category: "non_object", tax_basis: "Barang", normal_price: price } as never, "Produk"))).itemId;
    const { itemId } = await as(phm, (db) => saveItem(db, key(), null, { catalogItemId: catalog, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    const g1 = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t.tenantId, t.b1])).rows[0].id as string;
    const apt = (await as(phm, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Laporan", kind: "apotek" }))).depotId;
    const expiry = new Date(Date.now() + 300 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    const batch = (await as(phm, (db) => receiveCosted(db, key(), null, { itemId, batchNo: "RP-DLV-1", expiry, quantity: "5", reason: "stok_awal", unitCost: cost }))).batchId;
    await as(phm, (db) => transferBetweenDepots(db, key(), { fromDepotId: g1, toDepotId: apt, lines: [{ batchId: batch, quantity: "5" }] }));
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { counter: true }));
    await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: catalog, quantity: 1 }]));
    await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: price, cashTendered: price }]));
    const d = (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [invoiceId])).rows[0].id as string;
    await as(phm, (db) => prepareDispensing(db, key(), d, apt));
    await as(phm, (db) => handOver(db, key(), d, { checks: Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<(typeof CHECKS)[number], boolean> }));
    const out = await page(owner, "perawatan");
    expect([...out.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1])).toEqual(["K7"]);
    expect(text(out.split('data-kpi="K7"')[1].split("</li>")[0])).toContain("Rp95.000"); // 150.000 − 55.000
    expect(out).toContain('href="/laporan/kamus-kpi#k7"');
    expect(out).not.toContain("Belum ada data untuk periode ini.");
    expect((out.match(/<main/g) ?? []).length).toBe(1);
  }, 120_000);
  it("Laporan Stok through the page body with real stock below its minimum (a clinic of its own): K18 is three counts for the pharmacist's branch — 2 below minimum, 0 expiring, 0 count variance — each with its definition link; a sibling branch's items are not in it", async () => {
    const t = await tenant("PT Laporan Stok Sintetis");
    const owner = await person(t, "owner"); const phm = await person(t, "pharmacist", t.b1); const phmB = await person(t, "pharmacist", t.b2);
    const far = new Date(Date.now() + 400 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }); // far enough not to count as "expiring"
    const stocked = async (p: P, code: string, n: number) => {
      const cat = (await as(owner, (db) => publish(db, { kind: "material", code }, { name: `Bahan ${code}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
      const { itemId } = await as(p, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }));
      await as(p, (db) => receiveStock(db, key(), null, { itemId, batchNo: `${code}-1`, expiry: far, quantity: String(n), reason: "stok_awal" }));
      await as(p, (db) => setLevel(db, key(), null, itemId, "5", "10"));
    };
    await stocked(phm, "RP-STK-1", 1); await stocked(phm, "RP-STK-2", 2); // two items below their minimum of 5 at the pharmacist's branch
    await stocked(phm, "RP-STK-3", 9); // above its minimum: not counted
    await stocked(phmB, "RP-STK-4", 1); // below its minimum at the OTHER branch: not in the pharmacist's report
    const out = await page(phm, "stok");
    expect([...out.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1])).toEqual(["K18", "K18", "K18"]);
    const k18 = text(out);
    expect(k18).toMatch(/Di bawah minimum\D*2\b/);
    expect(k18).toMatch(/Kedaluwarsa dekat\D*0\b/);
    expect(k18).toMatch(/Selisih hitung\D*0\b/);
    expect(out).toContain('href="/laporan/kamus-kpi#k18"');
    expect(out).not.toContain("Belum ada data untuk periode ini.");
    expect(out).not.toContain('data-slot="branch-select"'); // a branch role has no branch chips
  }, 120_000);
  it("Laporan Marketing through the page body with a real lead (a clinic of its own): K13 is a real 0% (one lead, none paid), K14, K25 and K26 say 'Belum ada data' or a real zero — five cards, each with its definition link, a tenant-wide role gets the branch chips", async () => {
    const t = await tenant("PT Laporan Marketing Sintetis");
    const mk = await person(t, "marketing"); const cs = await person(t, "central_cs");
    const pid = await patient(t, t.b1);
    await as(cs, (db) => createLead(db, key(), { source: "instagram", patientId: pid, branchId: t.b1 } as never));
    const out = await page(mk, "marketing");
    expect([...out.matchAll(/data-kpi="(K\d+)"/g)].map((m) => m[1])).toEqual(["K13", "K14", "K25", "K26", "K26"]);
    expect(text(out.split('data-kpi="K13"')[1].split("</li>")[0])).toMatch(/0,0%/);
    expect(text(out.split('data-kpi="K13"')[1].split("</li>")[0])).toContain("1 lead");
    for (const k of ["k13", "k14", "k25", "k26"]) expect(out).toContain(`href="/laporan/kamus-kpi#${k}"`);
    expect(out).toContain('data-slot="branch-select"'); // marketing is tenant-wide: Semua Cabang + each branch
    expect(out).not.toContain("Belum ada data untuk periode ini.");
    expect(out).not.toMatch(/Unduh|\/ekspor/);
  }, 120_000);
  it("TEN-1 through the page body: another tenant's branch, a manager's other branch and a branch of another clinic are NOT FOUND; a malformed ?cabang= is ignored; a role outside the row is refused", async () => {
    await expect(page(OWN, "penjualan", { cabang: B.b1 })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(page(BOWN, "pasien", { cabang: A.b1 })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(page(MGR, "operasional", { cabang: A.b2 })).rejects.toThrow("NEXT_NOT_FOUND");
    const ignored = await page(OWN, "penjualan", { cabang: "x' or 1=1" });
    expect(text(ignored.split('data-kpi="K1"')[1].split("</li>")[0])).toContain("Rp1.000.000"); // all the role may see
    expect(await page(FIN, "operasional")).toContain("Anda tidak memiliki akses ke laporan operasional."); // finance is not in Laporan Operasional's row
  });
  it("empty and filtered-empty through the page: a clinic with no data says so; a branch filter without data offers 'Hapus Filter' back to the unfiltered report; neither shows Rp0 as a finding", async () => {
    const none = await page(BOWN, "perawatan");
    expect(none).toContain("Belum ada data untuk periode ini.");
    expect(none).not.toContain("data-kpi");
    const filtered = await page(OWN, "perawatan", { cabang: A.b2 });
    expect(filtered).toContain("Tidak ada data untuk filter ini.");
    expect(filtered).toMatch(/href="\/laporan\/perawatan"[^>]*>Hapus Filter/);
    expect(filtered).not.toContain("data-kpi");
  });
  it("authority: roles per K; a manager's other branch and a foreign branch are not found; another tenant sees none of A", async () => {
    const d = today();
    for (const [p, k] of [[MK, "k20"], [MK, "k21"], [FO, "k23"], [DOC, "k27"], [FIN, "k22"], [PH, "k26"], [FO, "k24"]] as const) {
      const call = (db: pg.PoolClient): Promise<unknown> => (k === "k21" || k === "k22" ? read[k](db, { asOf: d }) : read[k](db, { from: d, to: d }));
      expect(await code(as(p, call)), `${p.role} ${k}`).toBe("ERR_FORBIDDEN");
    }
    expect(await code(as(PH, (db) => read.k24(db, { from: d, to: d })))).toBe("ok"); // the pharmacist reads K24 (own branch)
    expect(await code(as(MGR, (db) => read.k20(db, { from: d, to: d, branchId: A.b2 })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BOWN, (db) => read.k20(db, { from: d, to: d, branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    expect(await as(BOWN, (db) => read.k20(db, { from: d, to: d }))).toEqual({ k3: M(0), invoices: C(0), average: { kind: "unavailable", reason: "no_data" } });
    expect(await as(BOWN, (db) => read.k22(db, { asOf: d }))).toEqual([]);
    expect(await code(as(OWN, (db) => read.k20(db, { from: d, to: "2020-01-01" })))).toBe("ERR_INVALID_INPUT");
    expect(await code(as(OWN, (db) => read.k22(db, { asOf: d, limit: 101 })))).toBe("ERR_INVALID_INPUT");
  });

  it("report_k27 reads no SOAP / clinical column and no report function is executable by PUBLIC", async () => {
    const src = (await h.admin.query(`select prosrc from pg_proc where proname = 'report_k27'`)).rows[0].prosrc as string;
    for (const c of ["subjective", "objective", "assessment", "plan_note", "icd10_codes", "vitals", "template_values", "reason"]) expect(src, c).not.toMatch(new RegExp(`\\.${c}\\b`));
    const pub = (await h.admin.query(`select count(*)::int c from pg_proc p where p.proname like 'report\\_%' and has_function_privilege('public', p.oid, 'execute')`)).rows[0].c;
    expect(pub).toBe(0);
  });
});
