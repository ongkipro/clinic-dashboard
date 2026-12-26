// Better Auth HTTP API for the vendor console (SEC-21): /vendor/api/auth/* on the vendor
// host only (src/lib/hosts.ts). Separate `__Host-vendor.*` cookies (SameSite=Strict);
// sessions are marked surface = vendor and the clinic app's /api/auth refuses them (and
// this handler refuses clinic sessions). Sign-up is disabled; vendor accounts are created
// by a platform owner (T-020 vendor_staff_create) or the one-time bootstrap.
import { vendorAuth } from "../../../_lib/server";
import { SESSION_HEADER } from "../../../_lib/step-up";

async function handle(request: Request): Promise<Response> {
  const { auth, checkSession } = await vendorAuth();
  // A code typed on a page of another sign-in: it is not that person's code, so it is not counted as his wrong one.
  const page = request.headers.get(SESSION_HEADER);
  if (page !== null) {
    const s = await checkSession(request.headers);
    if (s.gate !== "anonymous" && s.sessionId !== page) return Response.json({ code: "OTHER_SESSION" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  const response = await auth.handler(request);
  response.headers.set("cache-control", "no-store");
  return response;
}

export { handle as GET, handle as POST };
