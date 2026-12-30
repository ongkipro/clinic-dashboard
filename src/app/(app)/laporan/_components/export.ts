// Laporan › Unduh (UX-38, 19 §2.13 "ekspor (role-gated)", DEC-138 (7); HYG-AUDIT-22): the CSV of what the report page shows, all rows of every page. It
// runs the page's own loader (reportIn → loadReport + breakdowns), so every number equals the screen. Owner and Finance only, and only on
// a report page the role can open (the nav row): nothing the role cannot already see on screen. Every download appends the content-free
// export audit event (SEC-5: action export, object report, reason report_export_<id>) in the same transaction as the read; if the audit
// row cannot be written the download fails. No `server-only`: tests/reporting/report-export.test.ts runs it against PostgreSQL.
import type pg from "pg";
import type { Role } from "../../../../auth/policy";
import { record } from "../../../../modules/audit/audit";
import { needsCsvPrefix } from "../../../../modules/export/csv";
import { BY_ID, REPORTS, type ReportId } from "../../../../modules/reporting/reports/dictionary";
import { type Metric, show } from "../../../../modules/reporting/reports/metrics";
import { EXPORTERS, type Query, readersOf, reportIn } from "./load";
import type { Cell, ReportProps, ReportTableData } from "./report-view";

export const isReportId = (s: string): s is ReportId => Object.hasOwn(REPORTS, s);

// A cell a spreadsheet would read as a formula gets a leading apostrophe (needsCsvPrefix: a leading control character, or = + - @ at the start or
// after whitespace an importer may trim; review L2). A plain integer (a negative rupiah amount) stays a number. Every cell is quoted.
export function csvCell(v: string): string {
  const safe = needsCsvPrefix(v) && !/^-?\d+$/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}
const line = (cells: string[]) => cells.map(csvCell).join(",");

// Money is integer rupiah, counts and durations whole numbers; ratios and scores keep the screen's own text; unavailable keeps its copy.
function value(m: Metric): string {
  switch (m.kind) {
    case "money": return String(m.rupiah);
    case "count": return String(m.value);
    case "duration": return String(m.seconds);
    default: return show(m);
  }
}
const UNIT: Partial<Record<Metric["kind"], string>> = { money: "rupiah", count: "jumlah", duration: "detik", ratio: "persen", score: "skor" };
const cellText = (c: Cell) => (typeof c === "string" ? c : value(c));

function table(t: ReportTableData): string[] {
  const unit = (id: string) => {
    const kinds = new Set(t.rows.map((r) => r[id]).filter((c): c is Metric => typeof c !== "string" && c !== undefined).map((c) => c.kind));
    return kinds.has("money") ? " (Rp)" : kinds.has("duration") ? " (detik)" : "";
  };
  return [
    "",
    line([t.caption]),
    line(t.columns.map((c) => `${c.label}${unit(c.id)}`)),
    ...t.rows.map((r) => line(t.columns.map((c) => (r[c.id] === undefined ? "" : cellText(r[c.id]))))),
    ...(t.note ? [line([t.note])] : []),
  ];
}

export function reportCsv(p: ReportProps): string {
  const { branches, branchId } = p.filter;
  const branch = !branches ? "Cabang sesuai peran" : branchId === null ? "Semua Cabang" : branches.find((b) => b.id === branchId)?.name ?? "Cabang";
  const rows = [
    line(["Laporan", p.title]),
    line(["Periode", `${p.period.from} s.d. ${p.period.to}`]),
    line(["Cabang", branch]),
    ...(p.generatedAt ? [line(["Dibuat", p.generatedAt])] : []),
    "",
    line(["KPI", "Nama", "Nilai", "Satuan", "Dasar"]),
    ...p.kpis.map((k) => line([k.id, k.label ?? BY_ID.get(k.id)?.label ?? k.id, value(k.metric), (k.metric.kind === "count" && k.unit) || (UNIT[k.metric.kind] ?? ""), k.basis])),
    ...(p.table ? table(p.table) : []),
    ...(p.more ?? []).flatMap(table),
  ];
  return `﻿${rows.join("\r\n")}\r\n`;
}

export type ExportResult =
  | { kind: "csv"; body: string; filename: string }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | { kind: "error" };

export async function exportIn(db: pg.ClientBase, report: ReportId, role: Role, q: Query, now: Date = new Date()): Promise<ExportResult> {
  if (!EXPORTERS.includes(role) || !readersOf(report).includes(role)) return { kind: "forbidden" };
  const r = await reportIn(db, report, role, q, now, Infinity); // the file has every row, whatever page is open
  if (r.kind === "not-found") return { kind: "not-found" };
  if (r.state.kind === "permission") return { kind: "forbidden" };
  if (r.state.kind === "error" || r.state.kind === "blocked" || r.state.kind === "loading") return { kind: "error" };
  await record(db, { action: "export", objectKind: "report", reasonCode: `report_export_${report}` });
  const { from, to } = r.props.period;
  return { kind: "csv", body: reportCsv(r.props), filename: `laporan-${report}-${from}-${to}.csv` };
}
