// Shared same-origin check for public BOOKING_HOST route handlers (DEC-117 Rows 1/7/10, DEC-138 (5) / G-01).
// Enforces configured BOOKING_HOST (when set) and HTTPS scheme in production.
// Booking documents are served with `Referrer-Policy: no-referrer`; a same-origin HTML form POST from such a
// document carries `Origin: null` (Fetch standard), so `null` is accepted only together with the
// browser-controlled `Sec-Fetch-Site: same-origin`. Any other Fetch Metadata value is refused.
import type { NextRequest } from "next/server";
import { envOf } from "../modules/platform/residency";

export function isSameBookingOrigin(
  req: NextRequest,
  env: Partial<Record<string, string | undefined>> = process.env,
): boolean {
  const isProd = envOf(env.DEPLOY_ENV) === "production";
  const configuredBookingHost = env.BOOKING_HOST?.trim().toLowerCase() ?? "";
  // DEC-117 Rows 1/7/10: fail closed in production when BOOKING_HOST is unset/blank.
  const host = isProd ? configuredBookingHost : configuredBookingHost || (req.headers.get("host")?.trim().toLowerCase() ?? "");
  const origin = req.headers.get("origin")?.trim();
  if (!host || !origin) return false;
  const fetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin") return false;
  if (origin === "null") return fetchSite === "same-origin";
  try {
    const u = new URL(origin);
    const schemeOk = isProd ? u.protocol === "https:" : u.protocol === "https:" || u.protocol === "http:";
    return schemeOk && u.host.toLowerCase() === host;
  } catch {
    return false;
  }
}
