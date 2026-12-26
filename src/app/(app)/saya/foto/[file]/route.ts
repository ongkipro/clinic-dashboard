// The photo of a staff member or of a product (0636), for every staff member of the clinic. The name is the hash of the picture, so a new photo has a new address; an old photo,
// one taken away and one of another clinic are the same 404 (photo_open). Never stored by the
// browser, as every answer of the app host (proxy.ts): the computers of a clinic are shared.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { logFailure } from "../../../../../lib/log";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { openPhoto } from "../../../../../modules/org/photos/photos";

const none = (status = 404) => new Response(null, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export async function GET(_req: Request, ctx: RouteContext<"/saya/foto/[file]">) {
  const { file } = await ctx.params;
  const rc = await requestContext();
  if (rc.kind !== "ok") return none();
  try {
    const m = await withTenantContext(await appPool(), rc.active.context, (db) => openPhoto(db, file));
    if (!m) return none();
    return new Response(new Uint8Array(m.bytes), {
      headers: { "content-type": m.contentType, "content-length": String(m.bytes.length), "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch (e) {
    if (e instanceof CommandError) return none();
    logFailure("photo_serve_failed", e);
    return none(500);
  }
}
