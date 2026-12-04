// GET /media/public/<slug>/<sha256>.<ext> on the booking host (hosts.ts BOOKING_PREFIXES; HYG-AUDIT-10). See handler.ts.
import { appPool } from "../../../../../../modules/org/context/store";
import { handlePublicMediaGet } from "./handler";

export async function GET(_req: Request, ctx: RouteContext<"/media/public/[slug]/[file]">): Promise<Response> {
  const { slug, file } = await ctx.params;
  return handlePublicMediaGet(slug, file, { db: await appPool() });
}
