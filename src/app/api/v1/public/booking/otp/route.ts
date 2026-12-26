// Public booking OTP request & resend endpoint (PR-67, UX-24, OD-1 Option B; T-126).
// On the clinic's own host only, whose name alone decides the clinic (DOM-1); enforces same-origin Origin/Host, Turnstile (src/lib/turnstile.ts: fail-closed when configured or in production),
// fail-closed TRUSTED_IP_HEADER in production (both env var and non-empty header value required),
// strict no-store/no-referrer/noindex headers, signed HttpOnly masked-phone cookie (zero phone in URL),
// and fail-closed OTP sender availability before any PII/DB write.
import { randomBytes, randomInt } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import {
  BOOKING_COOKIES,
  bookingCookie,
  INTENT_REF_RE,
  publicBookingIntentRef,
  requestPublicBookingOtp,
  maskBookingPhone,
  resendPublicBookingOtp,
  signBookingCookiePayload,
  verifyBookingCookiePayload,
} from "../../../../../../modules/public-site/booking/db";
import { requestClinic, turnstileKeys } from "../../../../../../modules/public-site/hosts";
import { publicClientIp, verifyTurnstile } from "../../../../../../lib/turnstile";
import { birthDate as birthDateOf, bookingChoices, isSlot, TYPED_FIELDS, typedKey, normalizeSourceHint, todayJakarta, WRONG_FIELDS, type WrongField } from "../../../../../../modules/public-site/booking/model";
import { FORM_MAX, limitedBody } from "../../../../../../lib/limited-body";

const { intent: INTENT_COOKIE, mask: MASK_COOKIE, confirm: CONFIRM_COOKIE, form: FORM_COOKIE } = BOOKING_COOKIES;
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
  const opts = bookingCookie(0);
  resp.cookies.set(INTENT_COOKIE, "", opts);
  resp.cookies.set(MASK_COOKIE, "", opts);
  return resp;
}

export async function POST(request: NextRequest) {
  const db = await appPool().catch(() => null);
  const clinic = db ? await requestClinic(request, db, { write: true }) : 503;
  if (!db || typeof clinic === "number") {
    return new NextResponse(null, { status: typeof clinic === "number" ? clinic : 503, headers: SEC_HEADERS });
  }
  const slug = clinic.slug;
  const sent = await limitedBody(request, FORM_MAX);
  if (!sent) return new NextResponse(null, { status: 413, headers: SEC_HEADERS });

  // Relative Location (RFC 9110 §10.2.2): the browser resolves it against the clinic's host it posted to. `request.url` on the
  // standalone server is the app origin, which the booking CSP `form-action 'self'` blocks (HYG-AUDIT-2 browser evidence R-1).
  const redirectTo = (qs: string) =>
    new NextResponse(null, {
      status: 303,
      headers: { ...SEC_HEADERS, Location: `/booking?${qs}` },
    });

  // S4: in production TRUSTED_IP_HEADER and a non-empty value are both required (src/lib/turnstile.ts).
  const clientIp = publicClientIp(request.headers);
  if (!clientIp) {
    return new NextResponse(null, { status: 403, headers: SEC_HEADERS });
  }
  const isResend = request.nextUrl.searchParams.get("ulang") === "1";

  if (isResend) {
    // The step-4 form's choices travel back so the page keeps the treatment, branch and time it shows.
    const form4 = await sent.formData().catch(() => null);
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
      const cookieOpts = bookingCookie(300);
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
        return redirectTo(`langkah=4&galat=${msg.includes("resend_cooldown") ? "tunggu_kode" : "batas_permintaan"}&intent=${ref}&${choices4}`);
      }
      return redirectTo("langkah=1&galat=tidak_tersedia");
    }
  }

  const form = await sent.formData().catch(() => null);
  if (!form) {
    return new NextResponse(null, { status: 400, headers: SEC_HEADERS });
  }

  const choices = bookingChoices(form);
  // A refusal keeps what was typed (A4 F17): five minutes in a signed HttpOnly cookie of this browser, tied to the chosen treatment, branch and
  // time, never in the address and never in a log. Step 3 shows it again only on its own refusal; an accepted form drops it.
  const back = (step: 2 | 3, code: string) => {
    const resp = redirectTo(`langkah=${step}&galat=${code}&${choices}`);
    if (step !== 3) return resp;
    const typed = Object.fromEntries(TYPED_FIELDS.map((k) => [k, String(form.get(k) ?? "").trim().slice(0, 120)]));
    try {
      resp.cookies.set(FORM_COOKIE, signBookingCookiePayload({ ...typed, slug, untuk: typedKey(new URLSearchParams(choices)), exp: Math.floor(Date.now() / 1000) + 300 }), bookingCookie(300));
    } catch { /* no signing key: the refusal itself still has to arrive */ }
    return resp;
  };
  const turnstileToken = String(form.get("cf-turnstile-response") ?? "").trim();
  const env = process.env;
  if (!(await verifyTurnstile(turnstileToken, clientIp, request.headers.get("host"), env, turnstileKeys(clinic.slot, env).secret))) {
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

  if (!treatmentSlug || !branchSlug || !slotStartIso) return back(3, "tidak_tersedia");
  const nameOk = patientName.length >= 2 && patientName.length <= 120;
  if (!nameOk || !phoneE164 || !birthDate || (sexRaw !== "female" && sexRaw !== "male")) {
    const wrong: Record<WrongField, boolean> = { nama: !nameOk, hp: !phoneE164, lahir: !birthDate, jenis_kelamin: sexRaw !== "female" && sexRaw !== "male" };
    return back(3, WRONG_FIELDS.filter((k) => wrong[k]).join("-"));
  }

  const intentToken = randomBytes(24).toString("base64url");
  const otpCode = String(randomInt(100000, 1000000));

  try {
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

    const cookieOpts = bookingCookie(300);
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
    resp.cookies.set(CONFIRM_COOKIE, "", bookingCookie(0));
    resp.cookies.set(FORM_COOKIE, "", bookingCookie(0));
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
