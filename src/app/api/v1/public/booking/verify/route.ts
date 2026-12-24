// Public booking OTP verify & book endpoint (PR-67, UX-24, OD-1 Option B; T-126).
// BOOKING_HOST only; enforces same-origin Origin/Host, strict no-store/no-referrer/noindex headers,
// consumes HttpOnly intent cookie + 6-digit OTP atomically via public_booking_otp_verify_and_book,
// and issues an HMAC-signed short-lived HttpOnly confirmation cookie (never spoofable via URL query params).
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import {
  getPublicBookingConfirmation,
  INTENT_REF_RE,
  publicBookingIntentRef,
  signBookingCookiePayload,
  verifyBookingCookiePayload,
  verifyPublicBookingOtpAndBook,
} from "../../../../../../modules/public-site/booking/db";
import { isSameBookingOrigin } from "../../../../../../lib/public-origin";
import { bookingChoices } from "../../../../../(public)/[slug]/booking/model";

const INTENT_COOKIE = "cd_pub_booking_intent";
const MASK_COOKIE = "cd_pub_booking_mask";
const CONFIRM_COOKIE = "cd_pub_booking_confirm";
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const OTP_RE = /^[0-9]{6}$/;

const SEC_HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
} as const;

function clearIntentCookies(resp: NextResponse): NextResponse {
  const opts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  };
  resp.cookies.set(INTENT_COOKIE, "", opts);
  resp.cookies.set(MASK_COOKIE, "", opts);
  return resp;
}

export async function POST(request: NextRequest) {
  if (!isSameBookingOrigin(request)) {
    return new NextResponse(null, { status: 403, headers: SEC_HEADERS });
  }

  const slug = (request.nextUrl.searchParams.get("slug") ?? "").trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return new NextResponse(null, { status: 404, headers: SEC_HEADERS });
  }

  const intentToken = request.cookies.get(INTENT_COOKIE)?.value?.trim() ?? "";
  const form = await request.formData().catch(() => null);
  const otpCode = String(form?.get("kode") ?? "").trim();

  // Relative Location (RFC 9110 §10.2.2): the browser resolves it against the booking host it posted to. `request.url` on the
  // standalone server is the app origin, which the booking CSP `form-action 'self'` blocks (HYG-AUDIT-2 browser evidence R-1).
  const redirectTo = (qs: string) =>
    new NextResponse(null, {
      status: 303,
      headers: { ...SEC_HEADERS, Location: `/${encodeURIComponent(slug)}/booking?${qs}` },
    });

  // HYG-AUDIT-117: every return to step 4 keeps the choices, so a later slot_penuh still has them to reopen step 2 with.
  const choices = bookingChoices(form, ["layanan", "cabang", "dokter", "tanggal"]);

  // HYG-AUDIT-117: the form's own booking, not whatever this device's cookies hold now. Its code already used: show that booking.
  // Replaced by another person's booking in a second tab, or gone: say so, and leave the other booking's cookies and tries alone.
  const ref = String(form?.get("intent") ?? "");
  if (!intentToken || publicBookingIntentRef(intentToken) !== ref) {
    const done = verifyBookingCookiePayload<{ slug?: string; intent?: string }>(request.cookies.get(CONFIRM_COOKIE)?.value);
    if (INTENT_REF_RE.test(ref) && done?.slug === slug && done.intent === ref) return redirectTo(`selesai=1&intent=${ref}`);
    return redirectTo(`langkah=2&galat=sesi_berakhir&${choices}`);
  }
  const step4 = (code: string) =>
    redirectTo(`langkah=4&galat=${code}&intent=${ref}&${bookingChoices(form, ["layanan", "cabang", "dokter", "tanggal", "mulai"])}`);

  if (!OTP_RE.test(otpCode)) return step4("otp_salah");

  const commandKey = `pubbook:${createHash("sha256").update(`${slug}:${intentToken}`, "utf8").digest("hex").slice(0, 32)}`;

  try {
    const db = await appPool();
    const res = await verifyPublicBookingOtpAndBook(db, {
      slug,
      intentToken,
      otpCode,
      commandKey,
    });

    if (res.state === "not_found") {
      return new NextResponse(null, { status: 404, headers: SEC_HEADERS });
    }
    if (res.state === "otp_mismatch") {
      return step4("otp_salah");
    }
    if (res.state === "otp_expired") {
      return clearIntentCookies(redirectTo("langkah=1&galat=otp_kedaluwarsa"));
    }
    if (res.state === "otp_locked") {
      return clearIntentCookies(redirectTo("langkah=1&galat=otp_terkunci"));
    }
    if (res.state === "inactive") {
      return clearIntentCookies(redirectTo("langkah=1&galat=tidak_tersedia"));
    }

    const code = createHash("sha256")
      .update(`${slug}:${res.startsAt}:${commandKey}`, "utf8")
      .digest("hex")
      .slice(0, 8)
      .toUpperCase();

    // The booked treatment, branch and doctor come from the booking itself, never from this form (0205). The booking stands already:
    // a failed read only leaves these names off the confirmation.
    const booked = await getPublicBookingConfirmation(db, { slug, intentToken, commandKey }).catch(() => null);
    const names: Record<string, string> = {};
    if (booked?.state === "found") {
      names.cabang = booked.branchSlug;
      if (booked.treatmentSlug) names.layanan = booked.treatmentSlug;
      if (booked.doctorSlug) names.dokter = booked.doctorSlug;
    }

    const resp = clearIntentCookies(redirectTo(`selesai=1&intent=${ref}`));
    resp.cookies.set(
      CONFIRM_COOKIE,
      signBookingCookiePayload({
        slug,
        intent: ref,
        code,
        status: res.state,
        mulai: res.startsAt,
        ...(res.state === "held" && res.holdUntil ? { tahan: res.holdUntil } : {}),
        ...names,
        exp: Math.floor(Date.now() / 1000) + 300,
      }),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 300,
      },
    );
    return resp;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("ERR_GATE_CLOSED") || msg.includes("real_patient_gate") || msg.includes("ERR_NOT_FOUND")) {
      return clearIntentCookies(redirectTo("langkah=1&galat=tidak_tersedia"));
    }
    if (msg.includes("hold_exists")) return clearIntentCookies(redirectTo(`langkah=2&galat=masih_ditahan&${choices}`)); // one unpaid hold per number (0277)
    if (msg.includes("ERR_VERSION_CONFLICT")) {
      // HYG-AUDIT-48: back to step 2 with the treatment, branch, doctor and date, so the patient picks another time at once.
      return clearIntentCookies(redirectTo(`langkah=2&galat=slot_penuh&${choices}`));
    }
    // A server fault is not a wrong code (a wrong code is the otp_mismatch state above): the patient sees
    // "tidak tersedia" and keeps the intent cookie, so a retry of the same code is still possible.
    return step4("tidak_tersedia");
  }
}
