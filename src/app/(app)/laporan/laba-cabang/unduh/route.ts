// Laba per Cabang as CSV (PF-4): the table of the page in whole rupiah, one month per branch or twelve months. Counted by RATE-5 and written to the audit log.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { record } from "../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { branchProfit, missing } from "../../../../../modules/reporting/profit";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { monthName } from "../../../staf/kehadiran/labels";
import { csvCell } from "../../_components/export";
import { asked, monthTable, PATH, READERS, TITLE, yearTable } from "../data";

export async function GET(req: Request) {
  const a = asked(Object.fromEntries(new URL(req.url).searchParams));
  const refuse = (status: number, why: readonly [string, string]) => refuseExport(req, PATH, status, why, { bulan: a.month, ...(a.year && { tampil: "tahun" }) });
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(404, COMMON[404]);
  const c = rc.active.context;
  if (!(READERS as readonly string[]).includes(c.actingRole)) return refuse(403, COMMON[403]);
  try {
    const p = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db); // RATE-5
      const r = await branchProfit(db, a.month);
      if (a.year && a.branch && !r.branches.some((b) => b.id === a.branch)) return null;
      await record(db, { action: "export", objectKind: "report", objectId: a.branch ?? undefined, reasonCode: "branch_profit_exported" });
      return r;
    });
    if (!p) return refuse(404, COMMON[404]);
    const t = a.year ? yearTable(p, a.branch) : monthTable(p, a.month);
    const gone = t.columns.map((x) => (a.year || p.branches.some((b) => b.id === x.id) ? missing(x.rows) : []) as string[]);
    const line = (cells: (string | number)[]) => cells.map((x) => (typeof x === "number" ? String(x) : csvCell(x))).join(",");
    const body = [
      line([TITLE, a.year ? (p.branches.find((b) => b.id === a.branch)?.name ?? "Seluruh klinik") : monthName(a.month)]), "",
      line(["", ...t.columns.map((x) => (a.year ? monthName(x.id) : x.label))]),
      ...t.lines.map((l) => line([l.label, ...l.values.map((v, i) => (gone[i].includes(l.id) ? "Belum dicatat" : v))])),
    ].join("\r\n");
    return new Response(`\uFEFF${body}\r\n`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="laba-cabang-${a.month}.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(403, COMMON[403]);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(429, COMMON[429]);
    if (e instanceof CommandError) return refuse(404, COMMON[404]);
    throw e;
  }
}
