// Rekap Keluhan as CSV (VF-2): GET /keluhan/rekap/ekspor?bulan&cabang. The numbers of the page, one line per treatment or product and one per batch; no patient.
// Counted by RATE-5 and written to the audit log in the transaction of the read.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { UUID } from "../../../../../lib/form";
import { record } from "../../../../../modules/audit/audit";
import { complaintRecap } from "../../../../../modules/clinical/complaints/followed";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { listBranches } from "../../../../../modules/org/branches/branches";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { monthName } from "../../../kepatuhan/periods";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { csvCell } from "../../../laporan/_components/export";
import { RECAP_READERS } from "../../labels";

const MONTH = /^20[2-9]\d-(0[1-9]|1[0-2])$/;
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const [branch, month] = [q.get("cabang") ?? "", q.get("bulan") ?? ""];
  const refuse = (status: number, why: readonly [string, string]) => refuseExport(req, "/keluhan/rekap", status, why, { ...(UUID.test(branch) && { cabang: branch }), ...(MONTH.test(month) && { bulan: month }) });
  if (!UUID.test(branch) || !MONTH.test(month)) return refuse(400, COMMON[400]);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(404, COMMON[404]);
  const c = rc.active.context;
  if (!RECAP_READERS.has(c.actingRole)) return refuse(403, COMMON[403]);
  try {
    const r = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db); // RATE-5
      const recap = await complaintRecap(db, month, branch);
      await record(db, { action: "export", objectKind: "report", objectId: branch, reasonCode: "complaint_recap_exported" });
      return { recap, name: (await listBranches(db)).find((b) => b.id === branch)?.name ?? "" };
    });
    const line = (cells: (string | number)[]) => cells.map((x) => (typeof x === "number" ? String(x) : csvCell(x))).join(",");
    const body = [
      line(["Rekap Keluhan", r.name]), line(["Bulan", monthName(month)]), line(["Keluhan", r.recap.total]), line(["Belum selesai", r.recap.open]), line(["Belum dikaitkan", r.recap.unnamed]), "",
      line(["Jenis", "Nama", "Batch", "Keluhan", "Diberikan", "Belum selesai"]),
      ...r.recap.rows.flatMap((x) => [line([x.what === "tindakan" ? "Tindakan" : "Produk", x.name, "", x.complaints, x.done, x.open]),
        ...x.batches.map((b) => line(["Batch", b.item, b.batch_no, b.complaints, "", ""]))]),
    ].join("\r\n");
    return new Response(`\uFEFF${body}\r\n`, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="rekap-keluhan-${month}.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(403, COMMON[403]);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(429, COMMON[429]);
    if (e instanceof CommandError) return refuse(404, COMMON[404]);
    throw e;
  }
}
