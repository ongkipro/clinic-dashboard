// A picture of the clinic's own site for the preview, also before it is published (0430 site_media_own_get checks clinic and role).
import { withTenantContext } from "../../../../../../db/rls/context";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { readOwnMedia } from "../../../../../../modules/public-site/media";
import { logFailure } from "../../../../../../lib/log";

const none = () => new Response(null, { status: 404, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await params;
  const rc = await requestContext();
  if (rc.kind !== "ok") return none();
  try {
    const m = await withTenantContext(await appPool(), rc.active.context, (db) => readOwnMedia(db, file));
    if (!m) return none();
    return new Response(new Uint8Array(m.bytes), { headers: { "content-type": m.contentType, "content-length": String(m.bytes.length), "x-content-type-options": "nosniff" } });
  } catch (e) {
    if (/^ERR_FORBIDDEN/.test((e as Error).message ?? "")) return none();
    logFailure("site_preview_media_failed", e);
    return new Response(null, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
