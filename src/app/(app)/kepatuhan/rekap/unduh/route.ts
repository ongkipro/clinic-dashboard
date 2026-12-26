// Rekap untuk Dinas as CSV: the same rows as the page, for the same readers (a small number stays hidden). Every download is in the audit log.
import { CommandError } from "../../../../../lib/command";
import { toCsv } from "../../../../../modules/accounting/subledgers/subledgers";
import { record } from "../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { interim } from "../../periods";
import { ask, loadRecap } from "../data";
import { activityLines, wasteLines } from "../labels";

const refuse = (req: Request, status: keyof typeof COMMON) => refuseExport(req, "/kepatuhan/rekap", status, COMMON[status]);

export async function GET(req: Request) {
  const q = ask(Object.fromEntries(new URL(req.url).searchParams));
  try {
    const p = await loadRecap(q, async (db, b) => {
      if (q.cabang && q.cabang !== b.branch.id) throw new CommandError("ERR_NOT_FOUND"); // never another branch than the one asked for, and no export in the log
      await exportAllowance(db); // RATE-5
      await record(db, { action: "export", objectKind: "report", objectId: b.branch.id, reasonCode: "office_recap_exported" });
    });
    if (p.kind === "redirect" || p.kind === "no-branch" || p.kind === "choose") return refuse(req, 404);
    if (p.kind === "forbidden") return refuse(req, 403);
    const [lines, period] = p.d.part === "limbah" ? [wasteLines(p.d.w.rows), p.d.half] : [activityLines(p.d.a), p.d.month];
    const head = [["Cabang", p.branch.name], ["Periode", interim(period, p.today) ? `${period} (${interim(period, p.today)})` : period], []];
    return new Response(`\uFEFF${toCsv([...head, ...lines])}`, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="rekap-${p.d.part}-${period}.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(req, 403);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(req, 429);
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return refuse(req, 400);
    if (e instanceof CommandError) return refuse(req, 404);
    throw e;
  }
}
