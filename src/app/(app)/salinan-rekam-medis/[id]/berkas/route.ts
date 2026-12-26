// The file of a copy task, for whoever checks it (CLINICAL-39, 0239): POST only, same-origin, with the rendered context. record_copy_data decides
// role, branch, that the copy belongs to an open (or lately checked) task of the branch, and that nothing was signed after it; it writes the
// opening down (record_copy_rendered). Never cached; errors carry codes only.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { clinicClosed } from "../../../../../lib/refusal-text";
import { STALE_CONTEXT, staleContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { openTaskCopy } from "../../../../../modules/privacy/copy-tasks";
import { logFailure } from "../../../../../lib/log";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const COPY: Record<string, [number, string]> = {
  ERR_UNAUTHENTICATED: [401, "Sesi tidak aktif. Masuk kembali."],
  ERR_FORBIDDEN: [403, "Peran Anda tidak dapat membuka salinan rekam medis."],
  ERR_NOT_FOUND: [404, "Salinan ini tidak ditemukan di cabang Anda. Muat ulang halaman."],
  ERR_TENANT_SUSPENDED: [409, clinicClosed("Salinan belum bisa dibuka")],
  ERR_VERSION_CONFLICT: [409, STALE_CONTEXT],
  copy_outdated: [409, "Ada rekam medis yang ditandatangani atau diperbaiki setelah salinan ini dibuat. Buat salinan baru dulu."],
};
const refuse = (code: string) => {
  const [status, message] = COPY[code] ?? COPY.ERR_FORBIDDEN;
  return Response.json({ error: code, message }, { status, headers: NO_STORE });
};
function sameOrigin(req: Request): boolean {
  try {
    return new URL(req.headers.get("origin") ?? "").host.toLowerCase() === req.headers.get("host")?.toLowerCase();
  } catch {
    return false;
  }
}

export async function GET(): Promise<Response> {
  return new Response("Method Not Allowed", { status: 405, headers: { ...NO_STORE, allow: "POST" } });
}

export async function POST(req: Request, ctx: RouteContext<"/salinan-rekam-medis/[id]/berkas">): Promise<Response> {
  if (!sameOrigin(req)) return refuse("ERR_FORBIDDEN");
  const { id } = await ctx.params;
  if (!UUID.test(id)) return refuse("ERR_NOT_FOUND");
  const rc = await requestContext();
  if (rc.kind === "redirect") return refuse("ERR_UNAUTHENTICATED");
  if (rc.kind === "blocked") return refuse("ERR_FORBIDDEN");
  const f = await req.formData().catch(() => null);
  if (!f || staleContext(f, rc.active.context)) return refuse("ERR_VERSION_CONFLICT");
  try {
    const pdf = await withTenantContext(await appPool(), rc.active.context, (db) => openTaskCopy(db, id));
    return new Response(new Uint8Array(pdf), {
      headers: { ...NO_STORE, "content-type": "application/pdf", "content-disposition": `attachment; filename="salinan-rekam-medis-${id.slice(-8)}.pdf"` },
    });
  } catch (e) {
    const reason = (e as { reason?: string }).reason ?? "";
    if (e instanceof CommandError) return refuse(Object.hasOwn(COPY, reason) ? reason : e.code);
    logFailure("salinan: open failed", e);
    return Response.json({ error: "ERR_INTERNAL", message: "Salinan belum bisa dibuka. Coba lagi." }, { status: 500, headers: NO_STORE });
  }
}
