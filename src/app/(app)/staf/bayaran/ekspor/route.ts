// Rekap Bayaran as CSV (PF-2): GET /staf/bayaran/ekspor?bulan. One line per person as the page shows it, for the bank transfers of finance, then the cost per branch.
// Counted by RATE-5 and written to the audit log in the transaction of the read.
import type { Role } from "../../../../../auth/policy";
import { ROLE_LABEL } from "../../../../../components/shell/nav";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { record } from "../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { payMonth } from "../../../../../modules/pay/pay";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { csvCell } from "../../../laporan/_components/export";
import { MONTH, monthName, READERS, STATE } from "../labels";

export async function GET(req: Request) {
  const month = new URL(req.url).searchParams.get("bulan") ?? "";
  const refuse = (status: number, why: readonly [string, string]) => refuseExport(req, "/staf/bayaran", status, why, MONTH.test(month) ? { bulan: month } : {});
  if (!MONTH.test(month)) return refuse(400, COMMON[400]);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(404, COMMON[404]);
  const c = rc.active.context;
  if (!READERS.has(c.actingRole)) return refuse(403, COMMON[403]);
  try {
    const d = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db); // RATE-5
      const r = await payMonth(db, month);
      await record(db, { action: "export", objectKind: "report", objectId: r.id ?? c.staffId, reasonCode: "pay_sheet_exported" });
      return r;
    });
    const line = (cells: (string | number)[]) => cells.map((x) => (typeof x === "number" ? String(x) : csvCell(x))).join(",");
    const apart = d.batch?.apart ?? false;
    const body = [
      line(["Rekap Bayaran", monthName(month)]), line(["Dihitung dari", d.first_day, "sampai", d.last_day]), line(["Status", STATE[d.state][0]]), "",
      line(["Staf", "Peran", "Hadir", "Uang duduk", "Koreksi bulan lalu", "Bonus", "Tambahan", "Potongan", "Pajak dipotong", apart ? "Komisi (sudah dibayar terpisah)" : "Komisi", "Dibayarkan", "Catatan"]),
      ...d.people.map((p) => line([p.staff, p.roles.map((r) => ROLE_LABEL[r as Role] ?? r).join(", "), p.shifts, p.seat_paid, p.correction, p.bonus, p.addition, p.deduction, p.tax, p.commission - p.withheld, p.total, p.waits ? "Di bawah nol, ikut bulan depan" : ""])), "",
      line(["Cabang", "Uang duduk", "Bonus dan potongan", "Biaya"]), ...d.branches.map((b) => line([b.branch, b.seat, b.items, b.cost])),
    ].join("\r\n");
    return new Response(`\uFEFF${body}\r\n`, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="rekap-bayaran-${month}.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(403, COMMON[403]);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(429, COMMON[429]);
    if (e instanceof CommandError) return refuse(404, COMMON[404]);
    throw e;
  }
}
