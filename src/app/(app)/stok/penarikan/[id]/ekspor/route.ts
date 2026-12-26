// Penerima batch as CSV (P14): GET /stok/penarikan/<batch>/ekspor. The same people the page shows after Lacak penerima, for the same two roles (facility head,
// pharmacist), to call them. The trace itself writes the clinical read to the audit log, the export is written beside it. Counted by RATE-5.
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { record } from "../../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { recallTrace } from "../../../../../../modules/pharmacy/pharmacy";
import { COMMON, refuseExport } from "../../../../keuangan/export-refusal";
import { csvCell } from "../../../../laporan/_components/export";
import { RECALL_ROLES } from "../../../data";
import { when } from "../../../labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASIS = { consumed: "Dipakai di ruang tindakan", estimated: "Perkiraan pemakaian ruang", issued: "Dikeluarkan ke ruang" } as const;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const refuse = (status: number, why: readonly [string, string]) => refuseExport(req, "/stok/penarikan", status, why, UUID.test(id) ? { lacak: id } : {});
  if (!UUID.test(id)) return refuse(404, COMMON[404]);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(404, COMMON[404]);
  const c = rc.active.context;
  if (!RECALL_ROLES.includes(c.actingRole)) return refuse(403, COMMON[403]);
  try {
    const t = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db); // RATE-5
      const trace = await recallTrace(db, id);
      await record(db, { action: "export", objectKind: "report", objectId: id, reasonCode: "recall_recipients_exported" });
      return trace;
    });
    const line = (cells: (string | number)[]) => cells.map((x) => (typeof x === "number" ? String(x) : csvCell(x))).join(",");
    const body = [
      line(["Penerima batch", t.item.name]), line(["Batch", t.batch_no]), "", line(["Pasien", "No. RM", "Jumlah", "Satuan", "Lewat racikan", "Cara", "Waktu", "Dikembalikan"]),
      ...t.dispensed.map((x) => line([x.patient.name, x.patient.mrn ?? "", Number(x.quantity), x.unit ?? t.item.unit, x.through ? `${x.through} batch ${x.through_batch}` : "", "Diserahkan apotek", when(x.handed_at), 0])),
      ...t.room.map((x) => line([x.patient.name, x.patient.mrn ?? "", Number(x.quantity), x.unit ?? t.item.unit, x.through ? `${x.through} batch ${x.through_batch}` : "", BASIS[x.basis], when(x.at), Number(x.returned)])),
    ].join("\r\n");
    return new Response(`\uFEFF${body}\r\n`, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="penerima-batch.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(403, COMMON[403]);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(429, COMMON[429]);
    if (e instanceof CommandError) return refuse(404, COMMON[404]);
    throw e;
  }
}
