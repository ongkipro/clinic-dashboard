// Berkas Akuntan (MF-9): one ZIP of one month for the clinic's bookkeeper. Finance only, counted as one export (RATE-5), every part in the audit log.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { isPeriod } from "../../../../../modules/accounting/close/close";
import { accountantFile } from "../../../../../modules/accounting/file/month";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { COMMON, refuseExport } from "../../export-refusal";
import { jakartaToday } from "../../period";
import { EXPORTERS } from "../data";
import { exportLabel } from "../model";

const refuse = (req: Request, status: keyof typeof COMMON) => refuseExport(req, "/keuangan/ekspor", status, COMMON[status]);

export async function GET(req: Request) {
  const month = new URL(req.url).searchParams.get("bulan") ?? "";
  if (!isPeriod(month) || month > jakartaToday().slice(0, 7)) return refuse(req, 400);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(req, 404);
  if (!EXPORTERS.includes(rc.active.context.actingRole)) return refuse(req, 403);
  try {
    const { zip } = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      await exportAllowance(db); // RATE-5
      return accountantFile(db, month, exportLabel);
    });
    return new Response(Buffer.from(zip), {
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="berkas-akuntan-${month}.zip"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(req, 403);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(req, 429);
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return refuse(req, 400);
    if (e instanceof CommandError) return refuse(req, 404);
    throw e;
  }
}
