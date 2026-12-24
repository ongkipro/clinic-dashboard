// POST /api/v1/activity (HYG-AUDIT-120, IAM-7, SET-35): the clinic shell reports that the person at the screen typed or
// pointed (src/components/shell/activity.tsx), so a long form is not idle time. APP_HOST only (src/lib/hosts.ts). It is one
// ordinary request through requestContext(): the server decides, stamps its own clock, and refuses a locked, expired or
// revoked session exactly as a page does. The idle limit and the 12 h session end do not change. Same origin only, so
// another site cannot keep a session open. The request carries nothing and is not read; the answer is a bare status.
import type { NextRequest } from "next/server";
import { isSameBookingOrigin } from "../../../../lib/public-origin";
import { requestContext } from "../../../../modules/org/context/store";

const bare = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: NextRequest): Promise<Response> {
  // The shared same-origin rule, for the app host (as the site endpoint does for its own host).
  if (!isSameBookingOrigin(request, { DEPLOY_ENV: process.env.DEPLOY_ENV, BOOKING_HOST: process.env.APP_HOST })) return bare(403);
  const rc = await requestContext({ activity: true });
  return bare(rc.kind === "ok" ? 204 : 401);
}
