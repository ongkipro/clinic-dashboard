// Patient page .ics download handler on BOOKING_HOST (PRIV-15, PR-70).
// Checks host, cross-site fetch metadata, link token, session cookie, and patient_page_view identically to /aftercare/[token].
import type pg from "pg";
import { NextResponse, type NextRequest } from "next/server";
import { appointmentIcs, ICS_HEADERS } from "../../../../../../lib/ics";
import { aftercarePage, hashOf, sessionCookie, TOKEN } from "../../../../../../modules/crm/aftercare/aftercare";
import { envOf } from "../../../../../../modules/platform/residency";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_MINUTES = 60;

const REFUSE_HEADERS = {
  "cache-control": "private, no-store",
  "cdn-cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
} as const;

export async function handlePatientCalendarGet(
  request: NextRequest,
  db: pg.Pool | pg.ClientBase,
  params: { token: string; id: string },
  opts: { env?: Record<string, string | undefined>; now?: Date } = {},
): Promise<NextResponse> {
  const env = opts.env ?? process.env;
  const isProd = envOf(env.DEPLOY_ENV) === "production";
  const expectedHost = env.BOOKING_HOST?.trim().toLowerCase() ?? "";
  const reqHost = request.headers.get("host")?.trim().toLowerCase() ?? "";
  if (isProd ? !expectedHost || reqHost !== expectedHost : expectedHost !== "" && reqHost !== expectedHost) {
    return new NextResponse(null, { status: 403, headers: REFUSE_HEADERS });
  }
  if (request.headers.get("sec-fetch-site")?.trim().toLowerCase() === "cross-site") {
    return new NextResponse(null, { status: 403, headers: REFUSE_HEADERS });
  }

  const { token, id } = params;
  if (!TOKEN.test(token) || !UUID.test(id)) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }
  const session = request.cookies.get(sessionCookie(token))?.value ?? null;
  if (!session) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  const p = await aftercarePage(db, token, session, opts.now);
  if (p.state !== "verified" || !p.page) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  const appt = p.page.appointments.find((a) => a.id === id);
  if (!appt) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  const startMs = Date.parse(appt.starts_at);
  if (Number.isNaN(startMs)) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }
  const maybeEnd = (appt as { ends_at?: string | null }).ends_at;
  const endsAt =
    typeof maybeEnd === "string" && !Number.isNaN(Date.parse(maybeEnd)) && Date.parse(maybeEnd) > startMs
      ? maybeEnd
      : new Date(startMs + DEFAULT_MINUTES * 60_000).toISOString();

  const ics = appointmentIcs({
    uid: `janji-${hashOf(appt.id).slice(0, 16)}@klinikmu.id`,
    clinic: p.clinic_name,
    branch: appt.branch,
    address: appt.address,
    startsAt: appt.starts_at,
    endsAt,
    held: appt.state === "held",
    now: opts.now,
  });
  if (!ics) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  return new NextResponse(ics, { status: 200, headers: ICS_HEADERS });
}
