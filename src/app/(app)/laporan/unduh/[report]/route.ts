// Laporan › Unduh (DEC-138 (7); HYG-AUDIT-22): GET /laporan/unduh/<report>?periode|dari&sampai&cabang → the report's CSV, like the sibling
// exports (Keuangan › Kewajiban and Buku Besar CSV routes): Owner and Finance on a report they can open, audited (export.ts).
// An unknown report or no session is 404, another role 403, another tenant's branch 404, the sixth download in 5 minutes 429; always no-store.
import type { Role } from "../../../../../auth/policy";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { REPORTS } from "../../../../../modules/reporting/reports/dictionary";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { exportIn, isReportId } from "../../_components/export";

const NO_STORE = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

export async function GET(req: Request, ctx: { params: Promise<{ report: string }> }) {
  const { report } = await ctx.params;
  if (!isReportId(report)) return new Response("Tidak ditemukan", { status: 404, headers: NO_STORE });
  const sp = new URL(req.url).searchParams;
  const one = (k: string) => sp.get(k) ?? undefined;
  const rc = await requestContext();
  if (rc.kind !== "ok") return new Response("Tidak ditemukan", { status: 404, headers: NO_STORE });
  const c = rc.active.context;
  const q = { periode: one("periode"), dari: one("dari"), sampai: one("sampai"), cabang: one("cabang"), menurut: one("menurut") };
  const r = await withTenantContext(await appPool(), c, async (db) => {
    await exportAllowance(db); // RATE-5, before the report is built
    return exportIn(db, report, c.actingRole as Role, q);
  }).catch((e: unknown) => {
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return { kind: "limited" } as const;
    throw e;
  });
  // RATE-5: a browser goes back to the report, with its period, and reads why.
  if (r.kind === "limited") return refuseExport(req, REPORTS[report].href, 429, COMMON[429], Object.fromEntries(Object.entries(q).filter((x): x is [string, string] => x[1] !== undefined)));
  if (r.kind === "forbidden") return new Response("Tidak diizinkan", { status: 403, headers: NO_STORE });
  if (r.kind === "not-found") return new Response("Tidak ditemukan", { status: 404, headers: NO_STORE });
  if (r.kind === "error") return new Response("Laporan belum dapat dibuat. Coba lagi.", { status: 503, headers: NO_STORE });
  return new Response(r.body, {
    headers: { ...NO_STORE, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${r.filename}"` },
  });
}
