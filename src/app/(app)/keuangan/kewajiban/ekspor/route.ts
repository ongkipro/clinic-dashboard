// Ekspor Kewajiban (UX-22 ▸ Kewajiban primary action, A-14; T-104): one CSV per sub-ledger or transaction set for a period — ids, document
// numbers, branch codes, amounts and commission recipients only; no journal (step 2), no patient or clinical data. Owner and finance; the
// auditor reads without export. Audited in the database (subledger_export). A refusal answers its status (400, 403, 404); a browser that
// followed the link is taken back to Piutang & Kewajiban Layanan instead, which says why (?ekspor=).
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { EXPORT_KINDS, type ExportKind, exportRows, isCalendarDate, toCsv } from "../../../../../modules/accounting/subledgers/subledgers";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { COMMON, refuseExport } from "../../export-refusal";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const refuse = (req: Request, status: keyof typeof COMMON, period?: { dari: string; sampai: string }) => refuseExport(req, "/keuangan/kewajiban", status, COMMON[status], period);

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const kind = q.get("jenis") ?? "";
  const from = q.get("dari") ?? "";
  const to = q.get("sampai") ?? "";
  const branch = q.get("cabang") || null;
  const staff = q.get("staf") || null;
  if (!EXPORT_KINDS.includes(kind as ExportKind) || !isCalendarDate(from) || !isCalendarDate(to) || (branch && !UUID.test(branch)) || (staff && !UUID.test(staff))) {
    return refuse(req, 400);
  }
  const period = { dari: from, sampai: to };
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(req, 404, period);
  try {
    const rows = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      await exportAllowance(db); // RATE-5
      return exportRows(db, { kind: kind as ExportKind, from, to, branchId: branch, staffId: staff });
    });
    return new Response(`\uFEFF${toCsv(rows)}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="kewajiban-${kind}-${from}-${to}.csv"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(req, 403, period);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(req, 429, period);
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return refuse(req, 400, period);
    if (e instanceof CommandError) return refuse(req, 404, period);
    throw e;
  }
}
