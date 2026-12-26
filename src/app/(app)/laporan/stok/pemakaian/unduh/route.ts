// GET /laporan/stok/pemakaian/unduh: the CSV of what Pemakaian Bahan shows. Owner and Finance, audited, five downloads in five minutes; no session 404, another role 403.
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { record } from "../../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../../modules/export/allowance";
import { usageReport } from "../../../../../../modules/inventory/usage";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { COMMON, refuseExport } from "../../../../keuangan/export-refusal";
import { EXPORTERS, filters } from "../../../_components/load";
import { usageCsv } from "../csv";

const NO_STORE = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const text = (body: string, status: number) => new Response(body, { status, headers: NO_STORE });
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams, one = (k: string) => sp.get(k) ?? undefined;
  const rc = await requestContext();
  if (rc.kind !== "ok") return text("Tidak ditemukan", 404);
  const c = rc.active.context;
  if (!(EXPORTERS as readonly string[]).includes(c.actingRole)) return text("Tidak diizinkan", 403);
  const q = { periode: one("periode"), dari: one("dari"), sampai: one("sampai"), cabang: one("cabang") }, f = filters(q);
  if (!f.branch) return text("Tidak ditemukan", 404);
  try {
    const body = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db);
      const r = await usageReport(db, f.branch, f.from, f.to);
      await record(db, { action: "export", objectKind: "report", reasonCode: "report_export_material_usage" });
      return usageCsv(r, f.from, f.to);
    });
    return new Response(body, { headers: { ...NO_STORE, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="pemakaian-bahan-${f.from}-${f.to}.csv"` } });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuseExport(req, "/laporan/stok/pemakaian", 429, COMMON[429], Object.fromEntries(Object.entries(q).filter((x): x is [string, string] => x[1] !== undefined)));
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return text("Tidak ditemukan", 404);
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return text("Tidak diizinkan", 403);
    throw e;
  }
}
