// The clinic's own published pictures inside a preview: the booking host serves no clinic page, so the page's pictures come through its token.
import type { NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import { readPreviewToken } from "../../../../../../modules/public-site/design-preview";
import { resolvePublicDoctorPhoto } from "../../../../../../modules/public-site/doctors/db";
import { handlePublicMediaGet } from "../../../../media/public/[slug]/[file]/handler";

const HEADERS = { "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" };
const none = () => new Response(null, { status: 404, headers: HEADERS });

export async function GET(request: NextRequest, ctx: { params: Promise<{ token: string; ref: string[] }> }): Promise<Response> {
  const { token, ref } = await ctx.params;
  const slug = readPreviewToken(decodeURIComponent(token))?.slug;
  if (!slug) return none();
  if (ref.length === 4 && ref[0] === "media" && ref[1] === "public" && ref[2] === slug) return handlePublicMediaGet(slug, ref[3], { db: await appPool() });
  const version = request.nextUrl.searchParams.get("v") ?? "";
  if (ref.length === 6 && ref.slice(0, 4).join("/") === "api/v1/public/doctor-photo" && ref[4] === slug && /^[a-z0-9-]{2,60}$/.test(ref[5]) && /^[0-9a-f]{24}$/.test(version)) {
    const photo = await resolvePublicDoctorPhoto(slug, ref[5], version, await appPool());
    if (photo.state === "found") return new Response(new Uint8Array(photo.bytes), { headers: { ...HEADERS, "content-type": photo.mediaType } });
  }
  return none();
}
