// Laporan › Unduh (DEC-138 (7); HYG-AUDIT-22): GET /laporan/unduh/<report>?periode|dari&sampai&cabang → the report's CSV, like the sibling
// exports (Keuangan › Kewajiban and Buku Besar CSV routes): Owner and Finance on a report they can open, audited (export.ts).
// An unknown report or no session is 404, another role 403, another tenant's branch 404; always no-store.
import type { Role } from "../../../../../auth/policy";
import { withTenantContext } from "../../../../../db/rls/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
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
  const r = await withTenantContext(await appPool(), c, (db) =>
    exportIn(db, report, c.actingRole as Role, { periode: one("periode"), dari: one("dari"), sampai: one("sampai"), cabang: one("cabang") }));
  if (r.kind === "forbidden") return new Response("Tidak diizinkan", { status: 403, headers: NO_STORE });
  if (r.kind === "not-found") return new Response("Tidak ditemukan", { status: 404, headers: NO_STORE });
  if (r.kind === "error") return new Response("Laporan belum dapat dibuat. Coba lagi.", { status: 503, headers: NO_STORE });
  return new Response(r.body, {
    headers: { ...NO_STORE, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${r.filename}"` },
  });
}
