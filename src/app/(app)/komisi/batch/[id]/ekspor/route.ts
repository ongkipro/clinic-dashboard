// Ekspor per penerima (UX-16, 19:184; T-087): one CSV row per recipient of a submitted batch — the batch month, staff name and amounts only,
// no patient data. Readers: owner, finance, auditor; audited in the database (commission_batch_export). The month is a column and in the
// file name, so the file stands alone as the monthly PPh 21 input (NEEDS-REVIEW L9).
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { exportBatch, exportCsv } from "../../../../../../modules/commission/commission";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, ctx: RouteContext<"/komisi/batch/[id]/ekspor">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return new Response("Tidak ditemukan", { status: 404 });
  const rc = await requestContext();
  if (rc.kind !== "ok") return new Response("Tidak ditemukan", { status: 404 });
  try {
    const rows = await withTenantContext(await appPool(), rc.active.context, (db) => exportBatch(db, id));
    const period = /^\d{4}-\d{2}$/.test(rows[0]?.period ?? "") ? rows[0].period : null;
    return new Response(`\uFEFF${exportCsv(rows)}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="komisi-${period ? `${period}-` : ""}${id.slice(0, 8)}.csv"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof CommandError) return new Response("Tidak ditemukan", { status: 404 });
    throw e;
  }
}
