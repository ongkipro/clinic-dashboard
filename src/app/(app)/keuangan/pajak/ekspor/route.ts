// Ekspor Coretax (UX-22 ▸ Pajak, PR-98; T-106): one XML document of one tax month, downloaded by owner or finance. The database refuses
// (409, with the reason; Scenario PR-98 names the missing evidence; a browser goes back to Pajak, which says it, ?ekspor=) unless the tenant has an NPWP, is PKP for that month and the coretax_export
// gate is open; every refusal and download is audited there, and a download is logged with the SHA-256 of these exact bytes.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { DOC_KINDS, type DocKind, exportCoretax, isPeriod } from "../../../../../modules/accounting/coretax/coretax";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { COMMON, refuseExport } from "../../export-refusal";
import { DOC, REFUSED } from "../labels";

const NO_STORE = { "cache-control": "private, no-store" };
const PAGE = "/keuangan/pajak";
const refuse = (req: Request, status: keyof typeof COMMON, masa?: string) => refuseExport(req, PAGE, status, COMMON[status], masa ? { masa } : {});

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const period = q.get("masa") ?? "";
  const kind = (q.get("dokumen") ?? "") as DocKind;
  if (!isPeriod(period) || !DOC_KINDS.includes(kind)) return refuse(req, 400);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(req, 404, period);
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      await exportAllowance(db); // RATE-5
      return exportCoretax(db, { period, kind });
    });
    if (!r.ok) {
      const why = r.refused === "gate_closed" && r.missing?.length ? `${REFUSED.gate_closed}: ${r.missing.join(", ")}` : REFUSED[r.refused];
      return refuseExport(req, PAGE, 409, [why, r.refused], { masa: period });
    }
    return new Response(r.xml, {
      headers: {
        ...NO_STORE,
        "content-type": "application/xml; charset=utf-8",
        "content-disposition": `attachment; filename="${DOC[kind].file}-${period}.xml"`,
        "x-content-type-options": "nosniff",
        "x-content-sha256": r.sha256,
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
