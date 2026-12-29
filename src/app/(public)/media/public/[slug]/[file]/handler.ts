// The public site's hero photo and logo (HYG-AUDIT-10, PR-64): the response for /media/public/<slug>/<sha256>.<ext>. Unbound:
// public_site_media_get answers only for a file the live, published site's snapshot names exactly (unpublished, suspended, revoked
// counsel, another tenant's file: the same bare 404). The name is the content hash, so a found image is immutable (cacheable by the
// browser and the edge); a 404 is never cached (it may turn into an image at the next Terbitkan). src/proxy.ts leaves these headers
// alone on the booking host. Nothing is logged but the error name.
import type pg from "pg";
import type { ConfiguredObjects } from "../../../../../../lib/object-store";
import { resolvePublicSiteBySlug } from "../../../../../../modules/public-site/db";
import { readPublicMedia } from "../../../../../../modules/public-site/media";
import { sharePicture, sharePictureRef } from "../../../../../../modules/public-site/share-picture";
import { logFailure } from "../../../../../../lib/log";

export const MEDIA_CACHE = "public, max-age=31536000, immutable";
export const MEDIA_CSP = "default-src 'none'; sandbox";

// Not an uploaded file: the drawn picture of a shared link, for this published clinic's name and colour of now only; any other name stays not found.
async function drawnPicture(db: Pick<pg.Pool, "query">, slug: string, file: string) {
  if (!/^[0-9a-f]{64}\.png$/.test(file)) return null;
  const site = await resolvePublicSiteBySlug(slug, db);
  if (site.state !== "published") return null;
  const look = { slug: site.slug, brand: site.dto.brand, accent: site.look.accent };
  return sharePictureRef(look) === `/media/public/${slug}/${file}` ? { bytes: Buffer.from(await sharePicture(look)), contentType: "image/png" } : null;
}

export async function handlePublicMediaGet(slug: string, file: string, o: { db: Pick<pg.Pool, "query">; objects?: ConfiguredObjects | null }): Promise<Response> {
  try {
    const m = (await readPublicMedia(o.db, slug, file, o.objects)) ?? (await drawnPicture(o.db, slug, file));
    if (!m) return new Response(null, { status: 404, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    return new Response(new Uint8Array(m.bytes), {
      headers: {
        "content-type": m.contentType,
        "content-length": String(m.bytes.length),
        "cache-control": MEDIA_CACHE,
        "x-content-type-options": "nosniff",
        "content-security-policy": MEDIA_CSP,
      },
    });
  } catch (e) {
    logFailure("public_media_serve_failed", e);
    return new Response(null, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
