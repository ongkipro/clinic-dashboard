// One photo of the camera test. POST: the page sends it as it is, under a number it made itself, so a photo sent again after a lost answer is kept once
// (201 new, 200 the same one again, 409 another photo under that number). GET: its sender looks at it. Same origin, signed in, own photos only, and
// "not found" wherever the test is closed (lib/camera-test.ts). Nothing about a photo is logged.
import type { NextRequest } from "next/server";
import { cameraTestOpen } from "../../../../../../lib/camera-test";
import { UUID } from "../../../../../../lib/form";
import { limitedBody } from "../../../../../../lib/limited-body";
import { isSameBookingOrigin } from "../../../../../../lib/public-origin";
import { cutOff } from "../../../../../../lib/whole-image";
import { hasExif, sniff } from "../../../../../../modules/clinical/media/image";
import { MEDIA_MAX_BYTES } from "../../../../../../modules/clinical/schema";
import { requestContext } from "../../../../../../modules/org/context/store";
import { keep, one } from "../../received";

type Ctx = RouteContext<"/saya/uji-kamera/foto/[foto]">;
const HEADERS = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const bare = (status: number) => new Response(null, { status, headers: HEADERS });

export async function POST(request: NextRequest, ctx: Ctx): Promise<Response> {
  if (!cameraTestOpen(process.env.DEPLOY_ENV)) return bare(404);
  if (!isSameBookingOrigin(request, { DEPLOY_ENV: process.env.DEPLOY_ENV, BOOKING_HOST: process.env.APP_HOST })) return bare(403);
  const id = (await ctx.params).foto.toLowerCase();
  if (!UUID.test(id)) return bare(400);
  const rc = await requestContext();
  if (rc.kind !== "ok") return bare(401);
  const body = await limitedBody(request, MEDIA_MAX_BYTES);
  if (!body) return bare(413);
  const bytes = Buffer.from(await body.arrayBuffer());
  const image = sniff(bytes);
  if (!image || image.contentType === "application/pdf" || cutOff(bytes) || hasExif(bytes)) return bare(422);
  const kept = keep(rc.active.context, { id, bytes, contentType: image.contentType, width: image.width, height: image.height });
  if (kept.outcome === "other") return bare(409);
  const { width, height, arrivals } = kept.photo;
  return Response.json({ bytes: bytes.length, width, height, arrivals }, { status: kept.outcome === "new" ? 201 : 200, headers: HEADERS });
}

export async function GET(_request: NextRequest, ctx: Ctx): Promise<Response> {
  if (!cameraTestOpen(process.env.DEPLOY_ENV)) return bare(404);
  const rc = await requestContext();
  const photo = rc.kind === "ok" ? one(rc.active.context, (await ctx.params).foto.toLowerCase()) : undefined;
  if (!photo) return bare(404);
  return new Response(new Uint8Array(photo.bytes), {
    headers: { ...HEADERS, "content-type": photo.contentType, "content-length": String(photo.bytes.length), "content-disposition": "inline", "content-security-policy": "default-src 'none'; sandbox" },
  });
}
