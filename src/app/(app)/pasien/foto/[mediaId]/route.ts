// One clinical photo or document (HYG-AUDIT-43, PR-32, CLIN-021, CLIN-026): every load issues a fresh view token (random key, 60 s) and
// redeems it at once in the same transaction, so the database re-checks role, branch and removal (media_token_issue / media_token_redeem)
// and audits the view on every load. No token ever reaches HTML, so a lazy image below the fold never meets an expired link.
// `?ukuran=kecil`: the photo's thumbnail (the full image for a row without one). `?unduh=1`: purpose download, as an attachment.
// A document (PDF) is always an attachment, never rendered inline at the app origin. Any refusal is a bare 404; more than 60 loads a minute is a bare 429. Never cached (shared
// front-desk machines). Nothing clinical, no id and no token is logged.
// Served under /pasien/ (an existing app-host segment, hosts.ts RESERVED_SEGMENTS): a new top-level /media segment would need the host
// allow-list and the SQL reserved slugs changed too.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { issueToken, redeemToken } from "../../../../../modules/clinical/media/media";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../../modules/vendor/profile/profile";
import { logFailure } from "../../../../../lib/log";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGES = new Set(["image/jpeg", "image/png", "image/webp"]);
const notFound = () => new Response(null, { status: 404, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });

export async function GET(req: Request, ctx: RouteContext<"/pasien/foto/[mediaId]">): Promise<Response> {
  const { mediaId } = await ctx.params;
  if (!UUID.test(mediaId)) return notFound();
  const q = new URL(req.url).searchParams;
  const download = q.get("unduh") === "1";
  const thumb = !download && q.get("ukuran") === "kecil";
  const rc = await requestContext();
  if (rc.kind !== "ok") return notFound();
  try {
    // lazy: one token per load. media_token_issue and media_token_redeem each take tenant_actor_lock() (the tenant-wide staff_access
    // advisory xact lock), so every image load of a tenant serializes on it (short transactions; ≤ 12 thumbnails per host). Upgrade path:
    // a batch definer that issues view tokens for a page's media ids in one transaction, with the route only redeeming.
    const f = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const t = await issueToken(db, crypto.randomUUID(), mediaId, download ? "download" : "view", 60);
      return redeemToken(db, t.token, undefined, { thumb }); // the configured MediaStore (HYG-AUDIT-53)
    });
    const inline = !download && IMAGES.has(f.contentType);
    const name = f.fileName.replace(/[^\w.-]/g, "_");
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        "content-type": f.contentType,
        "content-length": String(f.bytes.length),
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    // RATE-4 (ACCESS-29): the 61st photo within a minute. The photo box says "tidak dapat dimuat" with its own Coba lagi.
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return new Response(null, { status: 429, headers: { "retry-after": "60", "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
    if (e instanceof CommandError || e instanceof GoLiveBlockedError) return notFound();
    logFailure("foto: serve failed", e);
    return new Response(null, { status: 500, headers: { "cache-control": "private, no-store" } });
  }
}
