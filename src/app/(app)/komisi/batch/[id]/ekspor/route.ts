// Ekspor per penerima (UX-16, 19:184; T-087): one CSV row per recipient of a submitted batch — the batch month, staff name, working status, amounts and dates only,
// no patient data. Readers: owner, finance, auditor; audited in the database (commission_batch_file). The month is a column and in the
// file name, so the file stands alone as the monthly PPh 21 input (NEEDS-REVIEW L9).
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { exportBatch, exportCsv } from "../../../../../../modules/commission/commission";
import { exportAllowance } from "../../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { COMMON, refuseExport } from "../../../../keuangan/export-refusal";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request, ctx: RouteContext<"/komisi/batch/[id]/ekspor">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return new Response("Tidak ditemukan", { status: 404 });
  const rc = await requestContext();
  if (rc.kind !== "ok") return new Response("Tidak ditemukan", { status: 404 });
  try {
    const file = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      await exportAllowance(db); // RATE-5
      return exportBatch(db, id);
    });
    const { period } = file;
    return new Response(`\uFEFF${exportCsv(file)}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="komisi-${period}-${id.slice(0, 8)}.csv"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuseExport(req, `/komisi/batch/${id}`, 429, COMMON[429]);
    if (e instanceof CommandError) return new Response("Tidak ditemukan", { status: 404 });
    throw e;
  }
}
