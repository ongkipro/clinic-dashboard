// One photo of a Cek Kondisi Online (VF-4): GET /cek-online/foto/{id}. The database decides who may open it and writes each opening down (online_check_photo_open).
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { UUID } from "../../../../../lib/form";
import { logFailure } from "../../../../../lib/log";
import { openCheckPhoto } from "../../../../../modules/clinical/online/checks";
import { appPool, requestContext } from "../../../../../modules/org/context/store";

const HEAD = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const say = (status: number, text: string) => new Response(text, { status, headers: { ...HEAD, "content-type": "text/plain; charset=utf-8" } });
const NONE = "Foto tidak ditemukan, atau peran Anda tidak membuka foto klinis.";

export async function GET(_req: Request, ctx: RouteContext<"/cek-online/foto/[id]">): Promise<Response> {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return say(404, NONE);
  const rc = await requestContext();
  if (rc.kind !== "ok") return say(404, NONE);
  try {
    const f = await withTenantContext(await appPool(), rc.active.context, (db) => openCheckPhoto(db, id));
    return new Response(new Uint8Array(f.bytes), { headers: { ...HEAD, "content-type": f.contentType, "content-length": String(f.bytes.length),
      "content-disposition": "inline", "content-security-policy": "default-src 'none'; sandbox" } });
  } catch (e) {
    if (e instanceof CommandError) return say(404, NONE);
    logFailure("cek-online: photo failed", e);
    return say(500, "Foto belum bisa dibuka. Coba lagi.");
  }
}
