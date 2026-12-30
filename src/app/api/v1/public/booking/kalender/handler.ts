// Public booking confirmation .ics download handler (PRIV-15, DOM-1).
// Serves one appointment calendar file on the clinic's own main host only, checking host, signed confirmation cookie,
// intent handle, and live clinic/site status identically to /[slug]/booking. No treatment name is included.
import type pg from "pg";
import { NextResponse, type NextRequest } from "next/server";
import { appointmentIcs, ICS_HEADERS } from "../../../../../../lib/ics";
import { resolvePublicSiteBySlug } from "../../../../../../modules/public-site";
import {
  BOOKING_COOKIES,
  getPublicBookingCatalog,
  INTENT_REF_RE,
  verifyBookingCookiePayload,
} from "../../../../../../modules/public-site/booking/db";
import { isSlot } from "../../../../../../modules/public-site/booking/model";
import { requestClinic } from "../../../../../../modules/public-site/hosts";

const { confirm: CONFIRM_COOKIE } = BOOKING_COOKIES;
const DEFAULT_MINUTES = 60;

const REFUSE_HEADERS = {
  "cache-control": "private, no-store",
  "cdn-cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
} as const;

export async function handleBookingCalendarGet(
  request: NextRequest,
  db: pg.Pool | pg.PoolClient,
  opts: { env?: Record<string, string | undefined>; now?: Date } = {},
): Promise<NextResponse> {
  const env = opts.env ?? process.env;
  const clinic = await requestClinic(request, db, { write: false, env });
  if (typeof clinic === "number") {
    return new NextResponse(null, { status: clinic, headers: REFUSE_HEADERS });
  }
  if (request.headers.get("sec-fetch-site")?.trim().toLowerCase() === "cross-site") {
    return new NextResponse(null, { status: 403, headers: REFUSE_HEADERS });
  }

  const ref = request.nextUrl.searchParams.get("intent")?.trim() ?? "";
  if (!INTENT_REF_RE.test(ref)) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  const payload = verifyBookingCookiePayload<{
    slug?: string;
    intent?: string;
    code?: string;
    status?: string;
    layanan?: string;
    cabang?: string;
    mulai?: string;
    akhir?: string;
  }>(request.cookies.get(CONFIRM_COOKIE)?.value, env);

  if (
    !payload ||
    payload.slug !== clinic.slug ||
    payload.intent !== ref ||
    typeof payload.code !== "string" ||
    !/^[A-F0-9]{8}$/.test(payload.code) ||
    (payload.status !== "held" && payload.status !== "confirmed") ||
    typeof payload.mulai !== "string" ||
    !isSlot(payload.mulai)
  ) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  const [catalog, site] = await Promise.all([
    getPublicBookingCatalog(db, clinic.slug),
    resolvePublicSiteBySlug(clinic.slug, db),
  ]);
  if (catalog.state !== "open" || site.state !== "published") {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  const bookedBranch = catalog.branches.find((b) => b.slug === payload.cabang);
  const place = site.dto.branches.find((b) => b.slug === payload.cabang);
  const startMs = Date.parse(payload.mulai);
  const durationMin = catalog.treatments.find((t) => t.slug === payload.layanan)?.durationMin;
  const endsAt =
    typeof payload.akhir === "string" && isSlot(payload.akhir) && Date.parse(payload.akhir) > startMs
      ? payload.akhir
      : new Date(startMs + (durationMin && durationMin > 0 ? durationMin : DEFAULT_MINUTES) * 60_000).toISOString();

  const ics = appointmentIcs({
    uid: `booking-${payload.code.toLowerCase()}@klinikmu.id`,
    clinic: catalog.brand,
    branch: bookedBranch?.name ?? null,
    address: place?.address ?? null,
    startsAt: payload.mulai,
    endsAt,
    held: payload.status === "held",
    now: opts.now,
  });
  if (!ics) {
    return new NextResponse(null, { status: 404, headers: REFUSE_HEADERS });
  }

  return new NextResponse(ics, { status: 200, headers: ICS_HEADERS });
}
