// Laporan Paket as CSV (PF-8): one line per package and month of sale, no names. Counted by RATE-5 and written to the audit log.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { UUID } from "../../../../../lib/form";
import { record } from "../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { packageReport } from "../../../../../modules/reporting/packages";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { csvCell } from "../../_components/export";
import { asked, PATH, READERS } from "../data";

export async function GET(req: Request) {
  const a = asked(Object.fromEntries(new URL(req.url).searchParams));
  const refuse = (status: number, why: readonly [string, string]) => refuseExport(req, PATH, status, why, { ...(a.branch && { cabang: a.branch }) });
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(404, COMMON[404]);
  const c = rc.active.context;
  if (!(READERS as readonly string[]).includes(c.actingRole)) return refuse(403, COMMON[403]);
  if (a.branch && !UUID.test(a.branch)) return refuse(404, COMMON[404]);
  try {
    const { rows } = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db); // RATE-5
      const r = await packageReport(db, a.branch);
      await record(db, { action: "export", objectKind: "report", objectId: r.branch_id ?? undefined, reasonCode: "packages_exported" });
      return r;
    });
    const line = (cells: (string | number)[]) => cells.map((x) => (typeof x === "number" ? String(x) : csvCell(x))).join(",");
    const body = [
      line(["Paket", "Bulan jual", "Terjual", "Nilai jual", "Sesi dipakai", "Total sesi", "Berjalan", "Lama tidak dipakai", "Berakhir dengan sisa", "Habis dipakai", "Habis lalu beli lagi", "Dibatalkan", "Masih terutang"]),
      ...rows.map((r) => line([r.name, r.month ?? "Sistem lama", r.sold, r.price, r.used, r.sessions, r.running, r.asleep, r.ended, r.finished, r.again, r.cancelled, r.owed])),
    ].join("\r\n");
    return new Response(`\uFEFF${body}\r\n`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="laporan-paket.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(403, COMMON[403]);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(429, COMMON[429]);
    if (e instanceof CommandError) return refuse(404, COMMON[404]);
    throw e;
  }
}
