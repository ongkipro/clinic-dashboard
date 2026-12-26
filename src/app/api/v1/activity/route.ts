// POST /api/v1/activity?staf=<id> (HYG-AUDIT-120, IAM-7, SET-35): the clinic shell reports that the person at the screen typed or
// pointed (src/components/shell/activity.tsx), so a long form is not idle time. APP_HOST only (src/lib/hosts.ts). It is one
// ordinary request through requestContext(): the server decides, stamps its own clock, and refuses a locked, expired or
// revoked session exactly as a page does. The idle limit and the 12 h session end do not change. Same origin only, so
// another site cannot keep a session open. Only the member of staff the page was drawn for is named: 409 when somebody else is signed in by now,
// so a page left behind is not taken for theirs. Nothing about the input is sent; the answer is a bare status.
// DELETE ?staf=<id>: the page covered itself because nobody was there; the session is locked as well (only ever stricter). 409, nothing locked,
// when an open session belongs to somebody else by now: a page left behind does not lock the person at the desk.
// GET ?staf=<id>: may a covered page open again, because the screen was unlocked in another tab? 204 only for an open session of the same
// member of staff the page was drawn for, 409 when somebody else is signed in by now. Not activity.
import type { NextRequest } from "next/server";
import { getAuth } from "../../../../auth/instance";
import { isSameBookingOrigin } from "../../../../lib/public-origin";
import { requestContext, sessionIsOf } from "../../../../modules/org/context/store";

const own = (request: NextRequest) => isSameBookingOrigin(request, { DEPLOY_ENV: process.env.DEPLOY_ENV, BOOKING_HOST: process.env.APP_HOST });
const bare = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: NextRequest): Promise<Response> {
  // The shared same-origin rule, for the app host (as the site endpoint does for its own host).
  if (!own(request)) return bare(403);
  const staff = request.nextUrl.searchParams.get("staf");
  if (staff && (await sessionIsOf(staff)) === false) return bare(409); // before the stamp: this input was not on a page of theirs
  const rc = await requestContext({ activity: true });
  if (rc.kind !== "ok") return bare(401);
  return bare(rc.active.context.staffId === staff ? 204 : 409);
}

export async function DELETE(request: NextRequest): Promise<Response> {
  if (!own(request)) return bare(403);
  const staff = request.nextUrl.searchParams.get("staf");
  if (staff && (await sessionIsOf(staff)) === false) return bare(409);
  await (await getAuth()).lock(request.headers);
  return bare(204);
}

export async function GET(request: NextRequest): Promise<Response> {
  const staff = request.nextUrl.searchParams.get("staf");
  if (staff && (await sessionIsOf(staff)) === false) return bare(409); // also while theirs is locked: 401 would keep this page under its cover
  const rc = await requestContext({ activity: false });
  if (rc.kind !== "ok") return bare(401);
  return bare(rc.active.context.staffId === staff ? 204 : 409);
}
