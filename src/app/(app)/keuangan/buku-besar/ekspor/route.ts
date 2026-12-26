// Ekspor Jurnal (UX-22 ▸ Buku Besar; T-105, A-14): the CSV journal (date, branch code, account, debit, credit, reference) — refused unless the
// posting map version is signed by the accountant AND the books are activated (0261: Mulai Buku Resmi). Finance only; the refusal and
// the export are audited in the database. A refusal answers its status (400, 403, 404, 409); a browser goes back to Jurnal & Buku Besar
// instead, which says why (?ekspor=).
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { exportJournal, isCalendarDate } from "../../../../../modules/accounting/ledger/ledger";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { COMMON, refuseExport } from "../../export-refusal";
import { EXPORT_REFUSAL } from "../labels";

const PAGE = "/keuangan/buku-besar";
const GATE = { posting_map_unsigned: "pemetaan", ledger_not_activated: "aktivasi", posting_incomplete: "tunggu" } as const;
const refuse = (req: Request, status: keyof typeof COMMON, period?: { dari: string; sampai: string }) => refuseExport(req, PAGE, status, COMMON[status], period);

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const from = q.get("dari") ?? "";
  const to = q.get("sampai") ?? "";
  if (!isCalendarDate(from) || !isCalendarDate(to) || to < from) return refuse(req, 400);
  const period = { dari: from, sampai: to };
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(req, 404, period);
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      await exportAllowance(db); // RATE-5
      return exportJournal(db, { from, to });
    });
    if (!r.ok) return refuseExport(req, PAGE, 409, [EXPORT_REFUSAL[GATE[r.refused]], GATE[r.refused]], period);
    return new Response(r.csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="jurnal-${from}-${to}.csv"`,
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
