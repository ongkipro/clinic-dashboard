// Public booking OTP request & resend endpoint (PR-67, UX-24, OD-1 Option B; T-126).
// BOOKING_HOST only; enforces same-origin Origin/Host, Turnstile (src/lib/turnstile.ts: fail-closed when configured or in production),
// fail-closed TRUSTED_IP_HEADER in production (both env var and non-empty header value required),
// strict no-store/no-referrer/noindex headers, signed HttpOnly masked-phone cookie (zero phone in URL),
// and fail-closed OTP sender availability before any PII/DB write.
import { randomBytes, randomInt } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import {
  INTENT_REF_RE,
  publicBookingIntentRef,
  requestPublicBookingOtp,
  maskBookingPhone,
  resendPublicBookingOtp,
  signBookingCookiePayload,
  verifyBookingCookiePayload,
} from "../../../../../../modules/public-site/booking/db";
import { isSameBookingOrigin } from "../../../../../../lib/public-origin";
import { publicClientIp, verifyTurnstile } from "../../../../../../lib/turnstile";
import { birthDate as birthDateOf, bookingChoices, isSlot, normalizeSourceHint, todayJakarta } from "../../../../../(public)/[slug]/booking/model";

const INTENT_COOKIE = "cd_pub_booking_intent";
const MASK_COOKIE = "cd_pub_booking_mask";
const CONFIRM_COOKIE = "cd_pub_booking_confirm";
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SEC_HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
} as const;

function normalizePhoneId(raw: string): string | null {
  const digits = raw.replace(/[\s().-]/g, "");
  const m = /^(?:\+?62|0)(8\d{7,12})$/.exec(digits);
  return m ? `+62${m[1]}` : null;
}

function clearBookingCookies(resp: NextResponse): NextResponse {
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

  // Relative Location (RFC 9110 §10.2.2): the browser resolves it against the booking host it posted to. `request.url` on the
  // standalone server is the app origin, which the booking CSP `form-action 'self'` blocks (HYG-AUDIT-2 browser evidence R-1).
  const redirectTo = (qs: string) =>
    new NextResponse(null, {
      status: 303,
      headers: { ...SEC_HEADERS, Location: `/${encodeURIComponent(slug)}/booking?${qs}` },
    });

  // S4: in production TRUSTED_IP_HEADER and a non-empty value are both required (src/lib/turnstile.ts).
  const clientIp = publicClientIp(request.headers);
  if (!clientIp) {
    return new NextResponse(null, { status: 403, headers: SEC_HEADERS });
  }
  const isResend = request.nextUrl.searchParams.get("ulang") === "1";

  if (isResend) {
    // The step-4 form's choices travel back so the page keeps the treatment, branch and time it shows.
    const form4 = await request.formData().catch(() => null);
    const choices4 = bookingChoices(form4, ["layanan", "cabang", "dokter", "tanggal", "mulai"]);
    const ref = String(form4?.get("intent") ?? "");
    const intentToken = request.cookies.get(INTENT_COOKIE)?.value?.trim() ?? "";
    if (!intentToken || publicBookingIntentRef(intentToken) !== ref) {
      // HYG-AUDIT-117: this form's code was already used for a booking at this clinic (a stale step 4): show that booking, and only
      // that one. The cookie of another person's booking on this device never gets a code from this form.
      const done = verifyBookingCookiePayload<{ slug?: string; intent?: string }>(request.cookies.get(CONFIRM_COOKIE)?.value);
      if (INTENT_REF_RE.test(ref) && done?.slug === slug && done.intent === ref) return redirectTo(`selesai=1&intent=${ref}`);
      return redirectTo(intentToken ? `langkah=2&galat=sesi_berakhir&${choices4}` : "langkah=1&galat=tidak_tersedia");
    }
    const newOtpCode = String(randomInt(100000, 1000000));
    try {
      const db = await appPool();
      const res = await resendPublicBookingOtp(db, {
        slug,
        intentToken,
        newOtpCode,
        clientIp,
      });
      if (res.state === "not_found") {
        // HYG-AUDIT-48: an unknown or finished intent starts over with a message, never a bare 404.
        return clearBookingCookies(redirectTo("langkah=1&galat=tidak_tersedia"));
      }
      if (res.state === "otp_locked") {
        return clearBookingCookies(redirectTo("langkah=1&galat=otp_terkunci"));
      }
      if (res.state === "otp_expired") {
        return clearBookingCookies(redirectTo("langkah=1&galat=otp_kedaluwarsa"));
      }
      if (res.state === "send_failed") {
        return redirectTo(`langkah=4&galat=kirim_gagal&intent=${ref}&${choices4}`);
      }
      // HYG-AUDIT-48: a "new code sent" notice, and the masked number re-signed for the code's new lifetime.
      const resp = redirectTo(`langkah=4&info=kode_baru&intent=${ref}&${choices4}`);
      const cookieOpts = {
        httpOnly: true,
        sameSite: "lax" as const,
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 300,
      };
      resp.cookies.set(INTENT_COOKIE, intentToken, cookieOpts);
      resp.cookies.set(
        MASK_COOKIE,
        signBookingCookiePayload({ slug, maskedPhone: res.maskedPhone, exp: Math.floor(Date.now() / 1000) + 300 }),
        cookieOpts,
      );
      return resp;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("ERR_RATE_LIMITED")) {
        return redirectTo(`langkah=4&galat=batas_permintaan&intent=${ref}&${choices4}`);
      }
      return redirectTo("langkah=1&galat=tidak_tersedia");
    }
  }

  const form = await request.formData().catch(() => null);
  if (!form) {
    return new NextResponse(null, { status: 400, headers: SEC_HEADERS });
  }

  const choices = bookingChoices(form);
  const back = (step: 2 | 3, code: string) => redirectTo(`langkah=${step}&galat=${code}&${choices}`);
  const turnstileToken = String(form.get("cf-turnstile-response") ?? "").trim();
  if (!(await verifyTurnstile(turnstileToken, clientIp, request.headers.get("host")))) {
    // A missing, expired or failed token (including no JavaScript) returns to step 3 with the verification message.
    return back(3, "verifikasi");
  }

  const treatmentSlug = String(form.get("layanan") ?? "").trim().toLowerCase();
  const branchSlug = String(form.get("cabang") ?? "").trim().toLowerCase();
  const doctorSlug = String(form.get("dokter") ?? "").trim().toLowerCase() || null;
  const slotStartIso = String(form.get("mulai") ?? "").trim();
  const patientName = String(form.get("nama") ?? "").trim();
  const phoneE164 = normalizePhoneId(String(form.get("hp") ?? ""));
  const born = (k: string) => String(form.get(k) ?? "").trim();
  const birthDate = birthDateOf(born("lahir_hari"), born("lahir_bulan"), born("lahir_tahun"), todayJakarta());
  const sexRaw = String(form.get("jenis_kelamin") ?? "").trim().toLowerCase();
  const sourceTag = normalizeSourceHint(String(form.get("sumber") ?? ""));

  if (
    !treatmentSlug ||
    !branchSlug ||
    !slotStartIso ||
    patientName.length < 2 ||
    patientName.length > 120 ||
    !phoneE164 ||
    (sexRaw !== "female" && sexRaw !== "male")
  ) {
    return back(3, !treatmentSlug || !branchSlug || !slotStartIso ? "tidak_tersedia" : "data_diri");
  }
  if (!birthDate) return back(3, "lahir");

  const intentToken = randomBytes(24).toString("base64url");
  const otpCode = String(randomInt(100000, 1000000));

  try {
    const db = await appPool();
    const res = await requestPublicBookingOtp(db, {
      slug,
      treatmentSlug,
      branchSlug,
      slotStartIso,
      doctorSlug,
      sourceTag,
      phoneE164,
      patientName,
      birthDate,
      sex: sexRaw,
      otpCode,
      intentToken,
      clientIp,
      promoWish: form.get("promo") === "ya",
    });

    if (res.state === "not_found") {
      return new NextResponse(null, { status: 404, headers: SEC_HEADERS });
    }
    if (res.state === "send_failed") {
      return back(3, "kirim_gagal");
    }

    const p = new URLSearchParams({
      langkah: "4",
      intent: publicBookingIntentRef(intentToken),
      layanan: treatmentSlug,
      cabang: branchSlug,
      sumber: sourceTag,
    });
    if (doctorSlug) p.set("dokter", doctorSlug);
    if (isSlot(slotStartIso)) p.set("mulai", slotStartIso); // step 4 shows the chosen time
    // the visit date travels on so a later "slot taken" (verify) can reopen step 2 on that date
    if (DATE_RE.test(String(form.get("tanggal") ?? "").trim())) p.set("tanggal", String(form.get("tanggal")).trim());

    const cookieOpts = {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 300,
    };
    const resp = redirectTo(p.toString());
    resp.cookies.set(INTENT_COOKIE, intentToken, cookieOpts);
    resp.cookies.set(
      MASK_COOKIE,
      signBookingCookiePayload({
        slug,
        maskedPhone: maskBookingPhone(phoneE164),
        exp: Math.floor(Date.now() / 1000) + 300,
      }),
      cookieOpts,
    );
    // HYG-AUDIT-117: an earlier booking's confirmation is over once this device asks for a next code.
    resp.cookies.set(CONFIRM_COOKIE, "", { ...cookieOpts, maxAge: 0 });
    return resp;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("ERR_RATE_LIMITED")) {
      return back(3, "batas_permintaan");
    }
    if (msg.includes("ERR_VERSION_CONFLICT")) {
      return back(2, "slot_penuh");
    }
    return back(3, "tidak_tersedia");
  }
}
