// HYG-AUDIT-48 /[slug]/booking feedback, by behaviour, without a database (the booking db module is mocked):
// - "Kirim Ulang Kode" answers step 4 with a "kode_baru" notice, the treatment/branch/doctor/date kept, and the masked-number cookie
//   re-signed (only the mask, never the number); an unknown intent starts over at step 1 with a message (no bare 404).
// - "Konfirmasi Jadwal" on a slot taken in the meantime returns to step 2 with the treatment, branch, doctor and date.
// - bookingChoices keeps only opaque slugs, the date and the slot, and normalises the source.
import { NextRequest } from "next/server";
import { notFoundBody } from "../../src/lib/not-found-page";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const resend = vi.hoisted(() => vi.fn());
const verify = vi.hoisted(() => vi.fn());
const request = vi.hoisted(() => vi.fn());
const confirmation = vi.hoisted(() => vi.fn());
const slotsOn = vi.hoisted(() => vi.fn());
const submitOnce = vi.hoisted(() => vi.fn((p: { label: string }) => p.label));
const cookieJar = vi.hoisted(() => new Map<string, string>());
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (k: string) => (cookieJar.has(k) ? { value: cookieJar.get(k) } : undefined) }) }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("../../src/modules/public-site", () => ({ resolvePublicSiteBySlug: async () => ({ state: "published", dto: { branches: [{ slug: "kemang", name: "Kemang", address: "Jl. Kemang Raya 1" }, { slug: "dago", name: "Dago", address: null }] } }) }));
vi.mock("../../src/app/(public)/[slug]/_shared", async (orig) => ({ ...(await orig<typeof import("../../src/app/(public)/[slug]/_shared")>()), FixedPage: ({ children }: { children: unknown }) => children }));
vi.mock("../../src/app/(public)/[slug]/booking/submit-once", () => ({ SubmitOnce: submitOnce }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => (await import("./clinic-host")).hostDb(["klinik-alpha"])) }));
vi.mock("../../src/modules/public-site/booking/db", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/public-site/booking/db")>()),
  getPublicBookingCatalog: async () => ({
    state: "open", slug: "klinik-alpha", brand: "Klinik Alpha", doctors: [{ slug: "dr-sari", name: "dr. Sari", branchSlugs: ["dago"] }],
    treatments: [{ slug: "facial-oksigen", name: "Facial Oksigen", durationMin: 30, dpRequired: false, dpAmount: null, branchSlugs: ["kemang", "dago"] }],
    branches: [
      { slug: "kemang", name: "Kemang", timezone: "Asia/Jakarta", whatsapp: null, dpBooking: false, dpCutoffHours: 24 },
      { slug: "dago", name: "Dago", timezone: "Asia/Makassar", whatsapp: "+6281298765432", dpBooking: false, dpCutoffHours: 24 },
    ],
  }),
  getPublicBookingSlots: slotsOn,
  getPublicBookingConfirmation: confirmation,
  requestPublicBookingOtp: request,
  resendPublicBookingOtp: resend,
  verifyPublicBookingOtpAndBook: verify,
}));
const { POST: OTP } = await import("../../src/app/api/v1/public/booking/otp/route");
const { POST: VERIFY } = await import("../../src/app/api/v1/public/booking/verify/route");
const { default: Page } = await import("../../src/app/(public)/[slug]/booking/page");
const { maskBookingPhone, publicBookingIntentRef, sha256Hex, signBookingCookiePayload, verifyBookingCookiePayload } = await import("../../src/modules/public-site/booking/db");
const { addDays, bookingChoices, dayLabel, NEUTRAL, todayIn, todayJakarta } = await import("../../src/modules/public-site/booking/model");

beforeEach(() => {
  resend.mockReset();
  verify.mockReset();
  request.mockReset();
  submitOnce.mockClear();
  confirmation.mockReset().mockResolvedValue({ state: "not_found" });
  slotsOn.mockReset().mockResolvedValue({ state: "open", slots: [] });
  cookieJar.clear();
  process.env.DEPLOY_ENV = "local";
});

const kept = { layanan: "facial-oksigen", cabang: "kemang", dokter: "dr-sari", tanggal: "2026-12-10", sumber: "situs-dokter" };
// What a step 4 form and address carry besides the choices: the handle of the booking they were made for (HYG-AUDIT-117).
const REF = publicBookingIntentRef("synthetic-intent-token");
const mine = { ...kept, intent: REF };
const req = (path: string, fields: Record<string, string>, cookie = "__Host-cd_pub_booking_intent=synthetic-intent-token") => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return new NextRequest(`http://klinik-alpha.klinik.localhost:3000${path}`, {
    method: "POST",
    headers: { host: "klinik-alpha.klinik.localhost:3000", origin: "http://klinik-alpha.klinik.localhost:3000", cookie },
    body: fd,
  });
};
const q = (res: Response) => {
  const loc = res.headers.get("location") ?? "";
  expect(loc).toMatch(/^\/booking\?/);
  return Object.fromEntries(new URL(loc, "http://klinik-alpha.klinik.localhost:3000").searchParams);
};

describe("Kirim Ulang Kode (HYG-AUDIT-48)", () => {
  it("answers step 4 with the new-code notice and the choices, and re-signs the masked number", async () => {
    resend.mockResolvedValueOnce({ state: "otp_sent", expiresAt: "2026-12-10T03:05:00Z", resendCount: 1, maskedPhone: maskBookingPhone("+6281234567890") });
    const res = await OTP(req("/api/v1/public/booking/otp?ulang=1", { ...mine, mulai: "2026-12-10T03:00:00.000Z" }));
    expect(res.status).toBe(303);
    expect(q(res)).toEqual({ langkah: "4", info: "kode_baru", ...mine, mulai: "2026-12-10T03:00:00.000Z" }); // step 4 shows the chosen time
    const mask = res.cookies.get("__Host-cd_pub_booking_mask")?.value;
    const payload = verifyBookingCookiePayload<{ slug: string; maskedPhone: string; exp: number }>(mask);
    expect(payload).toMatchObject({ slug: "klinik-alpha", maskedPhone: "+62812••••890" });
    expect(payload!.maskedPhone).toMatch(/^\+62\d{3}••••\d{3}$/); // the page's own check (page.tsx)
    expect(mask).not.toContain("4567");
    expect(res.cookies.get("__Host-cd_pub_booking_intent")?.value).toBe("synthetic-intent-token");
  });

  it("an unknown intent starts over at step 1 with a message and clears the cookies", async () => {
    resend.mockResolvedValueOnce({ state: "not_found" });
    const res = await OTP(req("/api/v1/public/booking/otp?ulang=1", mine));
    expect(res.status).toBe(303);
    expect(q(res)).toEqual({ langkah: "1", galat: "tidak_tersedia" });
    expect(res.cookies.get("__Host-cd_pub_booking_intent")?.value).toBe("");
  });

  it("a failed send keeps step 4 and the choices", async () => {
    resend.mockResolvedValueOnce({ state: "send_failed" });
    expect(q(await OTP(req("/api/v1/public/booking/otp?ulang=1", mine)))).toEqual({ langkah: "4", galat: "kirim_gagal", ...mine });
  });

  it("missing cookie, locked code, or expired code returns to step 2 with choices kept and clears intent cookies (N2, 9)", async () => {
    const withSlot = { ...mine, mulai: "2026-12-10T03:00:00.000Z" };
    // Missing cookie after 5 minutes: keeps choices and explains session expiry instead of tidak_tersedia.
    const gone = await OTP(req("/api/v1/public/booking/otp?ulang=1", withSlot, ""));
    expect(q(gone)).toEqual({ langkah: "2", galat: "sesi_berakhir", ...kept, mulai: "2026-12-10T03:00:00.000Z" });
    expect(resend).not.toHaveBeenCalled();

    // Locked and expired on resend: clear intent + mask cookies and keep choices on step 2.
    for (const [state, galat, expectedText] of [
      ["otp_locked", "otp_terkunci", "Kode OTP terkunci karena 5 kali salah. Pilih waktu lagi, lalu minta kode baru."],
      ["otp_expired", "otp_kedaluwarsa", "Kode OTP sudah kedaluwarsa. Pilih waktu lagi, lalu minta kode baru."],
    ] as const) {
      resend.mockResolvedValueOnce({ state });
      const res = await OTP(req("/api/v1/public/booking/otp?ulang=1", withSlot));
      expect(q(res)).toEqual({ langkah: "2", galat, ...kept, mulai: "2026-12-10T03:00:00.000Z" });
      expect(res.cookies.get("__Host-cd_pub_booking_intent")).toMatchObject({ value: "", maxAge: 0 });
      expect(res.cookies.get("__Host-cd_pub_booking_mask")).toMatchObject({ value: "", maxAge: 0 });
      const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(q(res)) }));
      expect(html).toContain(expectedText);
      expect(html).toContain("Facial Oksigen");
      expect(html).not.toContain("Ulangi dari awal");
      expect(html).not.toContain("Masukkan kode OTP");
      // Stale slot not in live slots is not shown as selected time in the summary.
      expect(html).not.toContain("10.00 WIB");
    }

    // Locked and expired on verify: same behaviour and cookie clearing so a new hold + new code stay required.
    for (const [state, galat] of [["otp_locked", "otp_terkunci"], ["otp_expired", "otp_kedaluwarsa"]] as const) {
      verify.mockResolvedValueOnce({ state });
      const res = await VERIFY(req("/api/v1/public/booking/verify", { ...withSlot, kode: "123456" }));
      expect(q(res)).toEqual({ langkah: "2", galat, ...kept, mulai: "2026-12-10T03:00:00.000Z" });
      expect(res.cookies.get("__Host-cd_pub_booking_intent")).toMatchObject({ value: "", maxAge: 0 });
      expect(res.cookies.get("__Host-cd_pub_booking_mask")).toMatchObject({ value: "", maxAge: 0 });
    }
  });
});

describe("Kirim Ulang Kode within the minute", () => {
  it("names the minute, not a limit; the limit itself keeps its own words", async () => {
    resend.mockRejectedValueOnce(new Error("ERR_RATE_LIMITED: resend_cooldown"));
    expect(q(await OTP(req("/api/v1/public/booking/otp?ulang=1", mine)))).toEqual({ langkah: "4", galat: "tunggu_kode", ...mine });
    resend.mockRejectedValueOnce(new Error("ERR_RATE_LIMITED: resend_limit"));
    expect(q(await OTP(req("/api/v1/public/booking/otp?ulang=1", mine)))).toEqual({ langkah: "4", galat: "batas_permintaan", ...mine });
  });
});

describe("Konfirmasi Jadwal on a taken slot (HYG-AUDIT-48)", () => {
  it("returns to step 2 with the treatment, branch, doctor and date", async () => {
    verify.mockRejectedValueOnce(new Error("ERR_VERSION_CONFLICT: slot_taken"));
    const res = await VERIFY(req("/api/v1/public/booking/verify", { ...mine, kode: "123456" }));
    expect(res.status).toBe(303);
    expect(q(res)).toEqual({ langkah: "2", galat: "slot_penuh", ...kept });
  });
});

// P08 (0277): one unpaid hold per number, and the exact end of a hold on the confirmation.
describe("a booking that waits for its DP", () => {
  it("a number that still has an unpaid hold is told so, not that the time is taken", async () => {
    verify.mockRejectedValueOnce(new Error("ERR_VERSION_CONFLICT: hold_exists"));
    const res = await VERIFY(req("/api/v1/public/booking/verify", { ...mine, kode: "123456" }));
    expect(q(res)).toEqual({ langkah: "2", galat: "masih_ditahan", ...kept });
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(q(res)) }));
    expect(html).toContain("masih punya booking yang menunggu DP");
  });
  it("the confirmation says until when and how to pay, never promises DP WhatsApp, and tailors the contact link to DP (1, N1, 2)", async () => {
    const { parseWhatsappConfig, setWhatsappConfigForTests } = await import("../../src/modules/messaging/cloud/config");
    const { whatsappSending } = await import("../../src/lib/sending");
    setWhatsappConfigForTests(parseWhatsappConfig({
      WHATSAPP_GRAPH_VERSION: "v21.0",
      WHATSAPP_APP_SECRET: "a".repeat(32),
      WHATSAPP_VERIFY_TOKEN: "verify-token-synthetic-16",
      WHATSAPP_OTP_PHONE_NUMBER_ID: "1234567890",
      WHATSAPP_OTP_ACCESS_TOKEN: "token-synthetic-1234567890",
    }));
    expect(whatsappSending()).toBe(true);
    try {
      confirmation.mockResolvedValueOnce({ state: "found", treatmentSlug: "facial-oksigen", branchSlug: "dago", doctorSlug: null });
      verify.mockResolvedValueOnce({ state: "held", startsAt: "2026-12-10T03:00:00Z", holdUntil: "2026-12-08T05:30:00Z" });
      const res = await VERIFY(req("/api/v1/public/booking/verify", { ...mine, kode: "123456" }));
      cookieJar.set("__Host-cd_pub_booking_confirm", res.cookies.get("__Host-cd_pub_booking_confirm")!.value);
      const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(q(res)) }));
      for (const x of [
        "Menunggu Uang Muka",
        "Bayar sebelum",
        "Selasa, 8 Des 2026, 13.30 WITA",
        "Hubungi klinik untuk membayar DP.",
        "sebutkan nama dan nomor WhatsApp",
        "Perlu bantuan untuk membayar DP?",
        "Tanya Cara Bayar DP lewat WhatsApp",
        "cara%20membayar%20DP",
      ]) expect(html).toContain(x);
      expect(html).not.toContain("Klinik mengirim cara membayar DP lewat WhatsApp");
      expect(html).not.toContain("Referensi:");

      // Confirmed booking even with WHATSAPP_* configured never promises a reminder when clinic readiness is unknown (N1).
      confirmation.mockResolvedValueOnce({ state: "found", treatmentSlug: "facial-oksigen", branchSlug: "dago", doctorSlug: null });
      verify.mockResolvedValueOnce({ state: "confirmed", startsAt: "2026-12-10T03:00:00Z" });
      const res2 = await VERIFY(req("/api/v1/public/booking/verify", { ...mine, kode: "123456" }));
      cookieJar.set("__Host-cd_pub_booking_confirm", res2.cookies.get("__Host-cd_pub_booking_confirm")!.value);
      const html2 = renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(q(res2)) }));
      expect(html2).toContain("Catat jadwal ini agar Anda tidak lupa.");
      expect(html2).not.toContain("Klinik mengirim pengingat lewat WhatsApp");
      expect(html2).toContain("Perlu mengubah jadwal?");
      expect(html2).toContain("jadwal%20kunjungan");
    } finally {
      setWhatsappConfigForTests(undefined);
    }
  });

  it("held booking contact falls back to tel: without target=_blank when the branch has only a landline", async () => {
    const { BookingView } = await import("../../src/app/(public)/[slug]/booking/view");
    const html = renderToStaticMarkup(
      BookingView({
        brand: "Klinik Alpha",
        whatsapp: "021 555 0101",
        catalog: { treatments: [], branches: [], doctors: [] },
        prefill: { treatmentSlug: null, branchSlug: null, doctorSlug: null, source: "situs" },
        step: 1,
        chosenDate: "2026-12-10",
        minDate: "2026-12-01",
        chosenSlot: null,
        scan: { from: "2026-12-10", until: "2026-12-16" },
        nextDates: [],
        slots: [],
        maskedPhone: null,
        wa: { href: "tel:0215550101", label: "Telepon 0215550101" },
        actions: { step1: "/booking", step2: "/booking", step3: "/x", step4: "/y", resend: "/z" },
        privacyHref: "/kebijakan-privasi",
        state: {
          kind: "confirmed",
          held: true,
          visit: { treatment: "Facial", doctor: null, branch: "Kemang", address: null, when: { day: "Kamis, 10 Desember 2026", time: "10.00 WIB" } },
          summary: "Hubungi klinik untuk membayar DP.",
          homeHref: "/",
          pageHref: null,
          againHref: "/booking",
        },
      }) as never,
    );
    const link = html.match(/<a [^>]*href="tel:0215550101"[^>]*>/)?.[0] ?? "";
    expect(link).toContain('href="tel:0215550101"');
    expect(link).not.toContain("target=");
  });
});

// HYG-AUDIT-117: a wrong code came back without the choices, so the next slot_penuh had nothing to reopen step 2 with.
describe("Konfirmasi Jadwal back to step 4 keeps the choices (HYG-AUDIT-117)", () => {
  const send = (fields: Record<string, string>) => VERIFY(req("/api/v1/public/booking/verify", fields));
  it("a malformed code, a wrong code and a server fault all carry the treatment, branch, doctor and date", async () => {
    expect(q(await send({ ...mine, kode: "12" }))).toEqual({ langkah: "4", galat: "otp_salah", ...mine });
    expect(verify).not.toHaveBeenCalled();
    verify.mockResolvedValueOnce({ state: "otp_mismatch", attemptsRemaining: 3 });
    expect(q(await send({ ...mine, kode: "123456" }))).toEqual({ langkah: "4", galat: "otp_salah", sisa: "3", ...mine });
    verify.mockRejectedValueOnce(new Error("boom"));
    expect(q(await send({ ...mine, kode: "123456" }))).toEqual({ langkah: "4", galat: "tidak_tersedia", ...mine });
  });

  it("wrong code, then a taken slot: the choices posted from the first redirect reach step 2", async () => {
    verify.mockResolvedValueOnce({ state: "otp_mismatch" });
    const { langkah, galat, ...again } = q(await send({ ...mine, kode: "000000" }));
    expect([langkah, galat]).toEqual(["4", "otp_salah"]);
    verify.mockRejectedValueOnce(new Error("ERR_VERSION_CONFLICT: slot_taken"));
    expect(q(await send({ ...again, kode: "123456" }))).toEqual({ langkah: "2", galat: "slot_penuh", ...kept });
  });
});

describe("the confirmation page (HYG-AUDIT-117)", () => {
  const signed = (slug = "klinik-alpha") => signBookingCookiePayload({ slug, intent: REF, code: "ABCDEF12", status: "confirmed", exp: Math.floor(Date.now() / 1000) + 300 });
  const show = async (query: Record<string, string>, confirm = signed()) => {
    if (confirm) cookieJar.set("__Host-cd_pub_booking_confirm", confirm);
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(query) }));
  };
  it("selesai=1 shows it with a link to book again; every other booking link starts a new booking while the cookie lives", async () => {
    const done = await show({ selesai: "1", intent: REF });
    expect(done).toContain("Jadwal Diterima");
    expect(done).toMatch(/<a href="\/booking"[^>]*>Buat janji lain<\/a>/);
    for (const query of [{}, { layanan: "facial-oksigen" }] as Record<string, string>[]) {
      const again = await show(query);
      expect(again).not.toContain("Jadwal Diterima");
      expect(again).toContain('data-booking="open"');
    }
  });

  it("a second Konfirmasi Jadwal after the booking, and Back to step 4, show the booking and never a wrong code", async () => {
    verify.mockResolvedValueOnce({ state: "confirmed", startsAt: "2026-12-10T03:00:00Z" });
    const first = await VERIFY(req("/api/v1/public/booking/verify", { ...mine, kode: "123456" }));
    expect(q(first)).toEqual({ selesai: "1", intent: REF });
    expect(first.cookies.get("__Host-cd_pub_booking_intent")?.value).toBe("");
    const confirm = first.cookies.get("__Host-cd_pub_booking_confirm")!.value;
    const second = await VERIFY(req("/api/v1/public/booking/verify", { ...mine, kode: "123456" }, `__Host-cd_pub_booking_confirm=${confirm}`));
    expect(verify).toHaveBeenCalledTimes(1);
    for (const query of [q(second), { langkah: "4", ...mine }]) {
      const html = await show(query, confirm);
      expect(html).toContain("Jadwal Diterima");
      expect(html).not.toContain("Kode OTP belum cocok");
      expect(html).not.toContain("Pilih waktu kunjungan");
    }
  });

  it("Kirim Ulang Kode after the booking shows the booking; another clinic's or no confirmation returns to step 2 with choices kept (N2)", async () => {
    const again = (cookie: string) => OTP(req("/api/v1/public/booking/otp?ulang=1", mine, cookie));
    expect(q(await again(`__Host-cd_pub_booking_confirm=${signed()}`))).toEqual({ selesai: "1", intent: REF });
    for (const cookie of ["", `__Host-cd_pub_booking_confirm=${signed("klinik-beta")}`, "__Host-cd_pub_booking_confirm=forged"]) {
      expect(q(await again(cookie))).toEqual({ langkah: "2", galat: "sesi_berakhir", ...kept });
    }
    expect(resend).not.toHaveBeenCalled();
  });

  it("shows one honest line when the patient page button is missing, and hides it when the button is shown (N4)", async () => {
    const withoutPage = await show({ selesai: "1", intent: REF });
    expect(withoutPage).toContain("Minta tautannya ke klinik.");
    expect(withoutPage).not.toContain("Buka Halaman Saya");

    const withPage = await show(
      { selesai: "1", intent: REF },
      signBookingCookiePayload({ slug: "klinik-alpha", intent: REF, code: "ABCDEF12", status: "confirmed", halaman: "http://booking.localhost:3000/aftercare/tok#kode=123456", exp: Math.floor(Date.now() / 1000) + 300 }),
    );
    expect(withPage).toContain("Buka Halaman Saya");
    // a visit within the clinic's limit of hours (SET-10, a same-day booking) cannot be changed there: no plain promise
    expect(withPage).toContain("sampai kapan bisa diubah atau dibatalkan");
    expect(withPage).not.toContain("Lihat, ubah, atau batalkan");
    expect(withPage).not.toContain("Minta tautannya ke klinik.");
  });

  it("step 4 without a confirmation of this clinic, or with a code still open, is not a booking", async () => {
    for (const confirm of ["", "forged", signed("klinik-beta")]) {
      cookieJar.clear();
      expect(await show({ langkah: "4", ...mine }, confirm)).not.toContain("Jadwal Diterima");
    }
    cookieJar.set("__Host-cd_pub_booking_intent", "synthetic-intent-token");
    const open = await show({ langkah: "4", galat: "otp_salah", ...mine });
    expect(open).toContain("Kode OTP belum cocok");
    expect(open).toContain("Masukkan kode OTP");
    // The code field is the thing to repair: marked, with the focus, and no link beside it that throws the booking away.
    const code = open.match(/<input[^>]*name="kode"[^>]*>/)?.[0] ?? "";
    expect(code).toMatch(/aria-invalid="true"/);
    expect(code).toMatch(/autofocus/i);
    expect(open).not.toContain("Ulangi dari awal");
    expect(await show({ langkah: "4", galat: "otp_salah", sisa: "3", ...mine })).toContain("Kode OTP belum cocok. Sisa 3 percobaan.");
    expect(await show({ langkah: "4", galat: "otp_salah", sisa: "<b>", ...mine })).toContain("Periksa lagi 6 angkanya");
    expect(await show({ langkah: "4", galat: "tunggu_kode", ...mine })).toContain("Tunggu 1 menit");
  });

  it("a code for a next booking drops the earlier confirmation, so a failed next booking never shows the earlier one as its own", async () => {
    request.mockResolvedValueOnce({ state: "otp_sent" });
    const res = await OTP(req("/api/v1/public/booking/otp", { ...kept, mulai: "2026-12-10T03:00:00.000Z", nama: "Pasien Sintetis", hp: "081234567890", lahir_hari: "15", lahir_bulan: "1", lahir_tahun: "1990", jenis_kelamin: "female" }, `__Host-cd_pub_booking_confirm=${signed()}`));
    expect(q(res)).toMatchObject({ langkah: "4" });
    expect(res.cookies.get("__Host-cd_pub_booking_confirm")).toMatchObject({ value: "", maxAge: 0 });
  });

  it("Konfirmasi Jadwal locks after the first submit, like Kirim Kode (SubmitOnce)", async () => {
    cookieJar.set("__Host-cd_pub_booking_intent", "synthetic-intent-token");
    await show({ langkah: "4", ...mine });
    expect(submitOnce.mock.calls.map(([p]) => p.label)).toEqual(["Konfirmasi Jadwal", "Kirim Ulang Kode"]);
  });
});

// Review of HYG-AUDIT-117: the confirmation, the masked number and the code belong to the booking the page or form was made for,
// never to whatever cookie this device holds now (two tabs, a clinic tablet, a family phone).
describe("one device, two people (HYG-AUDIT-117)", () => {
  const url = (res: Response) => q(res);
  const keep = (res: Awaited<ReturnType<typeof OTP>>) => {
    for (const c of res.cookies.getAll()) {
      if (c.value && c.maxAge !== 0) cookieJar.set(c.name, c.value);
      else cookieJar.delete(c.name);
    }
    return url(res);
  };
  const sent = () => [...cookieJar].map(([k, v]) => `${k}=${v}`).join("; ");
  const open = async (query: Record<string, string>) => {
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(query) }));
  };
  // The fields of one of the page's POST forms, as the browser would send them.
  const fieldsOf = (html: string, action: string) => {
    const form = [...html.matchAll(/<form [^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.slice(0, f.indexOf(">")).includes(action)) ?? "";
    expect(form).not.toBe("");
    return Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  };
  const askCode = async (hp: string) => {
    request.mockResolvedValueOnce({ state: "otp_sent" });
    return keep(await OTP(req("/api/v1/public/booking/otp", { ...kept, mulai: "2026-12-10T03:00:00.000Z", nama: "Pasien Sintetis", hp, lahir_hari: "15", lahir_bulan: "1", lahir_tahun: "1990", jenis_kelamin: "female" }, sent())));
  };
  const confirm = async (fields: Record<string, string>) => keep(await VERIFY(req("/api/v1/public/booking/verify", { ...fields, kode: "123456" }, sent())));
  const again = async (fields: Record<string, string>) => keep(await OTP(req("/api/v1/public/booking/otp?ulang=1", fields, sent())));

  it("two tabs: after A's booking, B's confirm, resend, reload and Back never show it; A's second tap still does", async () => {
    const b4 = await askCode("081234567890");
    const bHtml = await open(b4);
    const bVerify = fieldsOf(bHtml, "/verify");
    const bResend = fieldsOf(bHtml, "ulang=1");
    const a4 = await askCode("081298765432");
    const aVerify = fieldsOf(await open(a4), "/verify");
    confirmation.mockResolvedValueOnce({ state: "found", treatmentSlug: "facial-oksigen", branchSlug: "dago", doctorSlug: null });
    verify.mockResolvedValueOnce({ state: "confirmed", startsAt: "2026-12-10T03:00:00Z" });
    const aDone = await confirm(aVerify);
    const aDoneHtml = await open(aDone);
    expect(aDoneHtml).toContain("Jadwal Diterima");
    expect(aDoneHtml).toContain("11.00 WITA");
    expect(aDoneHtml).not.toContain("Referensi:");

    // B's answers are B's own refusals, never the "booked" address of A's confirmation
    const [bConfirm, bAgain] = [await confirm(bVerify), await again(bResend)];
    expect(bConfirm).toMatchObject({ langkah: "2", galat: "sesi_berakhir" });
    expect(bAgain).toMatchObject({ langkah: "2", galat: "sesi_berakhir" });
    for (const to of [bConfirm, bAgain, b4, { langkah: "4", ...kept }, { selesai: "1" }]) {
      const html = await open(to);
      expect(html).not.toContain("Jadwal Diterima");
      expect(html).not.toContain("11.00 WITA");
    }
    expect(verify).toHaveBeenCalledTimes(1);
    expect(resend).not.toHaveBeenCalled();

    expect(await open(await confirm(aVerify))).toContain("11.00 WITA");
    expect(await open(a4)).toContain("11.00 WITA");
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("two tabs, A not confirmed yet: B's form never spends A's code tries, never resends to A, and B's page never shows A's number", async () => {
    const b4 = await askCode("081234567890");
    const bHtml = await open(b4);
    expect(bHtml).toContain("+62812••••890");
    const a4 = await askCode("081298765432");
    for (const to of [await confirm(fieldsOf(bHtml, "/verify")), await again(fieldsOf(bHtml, "ulang=1")), b4]) {
      const html = await open(to);
      expect(html).toContain("sudah tidak berlaku di perangkat ini");
      expect(html).not.toContain("••••432");
      expect(html).not.toContain("Masukkan kode OTP");
    }
    expect(verify).not.toHaveBeenCalled();
    expect(resend).not.toHaveBeenCalled();
    // A's own tab still works
    expect(await open(a4)).toContain("+62812••••432");
  });

  it("one after the other: A's booking is not shown to B, whose code request failed and who goes back to a step 4", async () => {
    const a4 = await askCode("081298765432");
    verify.mockResolvedValueOnce({ state: "held", startsAt: "2026-12-10T03:00:00Z" });
    await confirm(fieldsOf(await open(a4), "/verify"));
    request.mockResolvedValueOnce({ state: "send_failed" });
    const b3 = keep(await OTP(req("/api/v1/public/booking/otp", { ...kept, mulai: "2026-12-10T03:00:00.000Z", nama: "Pasien Sintetis", hp: "081234567890", lahir_hari: "15", lahir_bulan: "1", lahir_tahun: "1990", jenis_kelamin: "female" }, sent())));
    for (const query of [b3, { langkah: "4", ...kept }, { langkah: "4", ...kept, intent: "0".repeat(32) }, { langkah: "4", ...kept, intent: "active" }]) {
      const html = await open(query);
      expect(html).not.toContain("Jadwal Diterima");
      expect(html).not.toContain('data-booking="confirmed"');
    }
  });

  it("the public handle is neither the intent token nor its stored hash", async () => {
    const a4 = await askCode("081298765432");
    const token = cookieJar.get("__Host-cd_pub_booking_intent")!;
    expect(a4.intent).toMatch(/^[0-9a-f]{32}$/);
    expect(await open(a4)).not.toContain(token);
    expect(sha256Hex(`intent:${token}`)).not.toContain(a4.intent);
  });
});

// P22: the confirmation names the booked visit from the booking itself (0205), never from the form or the address.
describe("what the confirmation shows (P22)", () => {
  const render = async (query: Record<string, string>) => {
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(query) }));
  };
  const book = async (state: "confirmed" | "held" = "confirmed") => {
    verify.mockResolvedValueOnce({ state, startsAt: "2026-12-10T03:15:00Z" });
    const res = await VERIFY(req("/api/v1/public/booking/verify", { ...mine, mulai: "2026-12-24T09:00:00Z", kode: "123456" }));
    cookieJar.set("__Host-cd_pub_booking_confirm", res.cookies.get("__Host-cd_pub_booking_confirm")!.value);
    return render({ ...q(res), layanan: "facial-lain", cabang: "kemang", mulai: "2026-12-24T09:00:00Z" });
  };

  it("treatment, branch, day and time of the booking, that branch's WhatsApp, a way home and no step bar", async () => {
    confirmation.mockResolvedValue({ state: "found", treatmentSlug: "facial-oksigen", branchSlug: "dago", doctorSlug: null });
    const html = await book();
    // the reader is asked with the token this booking was made with, and the command key of the booking
    expect(confirmation.mock.calls[0][1]).toEqual({ slug: "klinik-alpha", intentToken: "synthetic-intent-token", commandKey: verify.mock.calls[0][1].commandKey });
    for (const t of ["Facial Oksigen", "Dago", "Kamis, 10 Desember 2026", "11.15 WITA", "wa.me/6281298765432", "Perlu mengubah jadwal?", "Simpan ke Kalender", "berlaku 5 menit", `/api/v1/public/booking/kalender?intent=${REF}`]) expect(html).toContain(t);
    expect(html).toMatch(/<a href="\/"[^>]*>Kembali ke Beranda<\/a>/);
    // the form said Kemang and the address 24 December: neither is shown
    for (const t of ["Kemang", "24 Desember", "Langkah membuat janji"]) expect(html).not.toContain(t);
  });

  it("the booking stands when the names cannot be read: day, time and clinic contact guidance stay without reference", async () => {
    confirmation.mockRejectedValue(new Error("boom"));
    const html = await book();
    expect(html).toContain("Jadwal Diterima");
    expect(html).toContain("10.15 WIB");
    expect(html).toContain("sebutkan nama dan nomor WhatsApp");
    expect(html).not.toContain("Referensi:");
    expect(html).not.toContain("Facial Oksigen");
  });

  it("a held booking says it waits for the deposit", async () => {
    const html = await book("held");
    expect(html).toContain("Menunggu Uang Muka");
    expect(html).not.toContain("Jadwal Diterima");
  });
});

describe("step 2 opens on a free date (P22)", () => {
  const render = async (query: Record<string, string>) => {
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(query) }));
  };
  const today = todayJakarta();
  const day = (n: number) => addDays(today, n);
  const freeOn = (...days: string[]) => slotsOn.mockImplementation(async (_db: unknown, p: { date: string }) => ({
    state: "open", slots: days.includes(p.date) ? [{ startsAt: `${p.date}T02:00:00Z`, localTime: "09:00" }, { startsAt: `${p.date}T09:00:00Z`, localTime: "16:00" }] : [],
  }));

  it("no date chosen: the first free one, the next three as links, times under Pagi and Sore; at most seven reads", async () => {
    freeOn(day(1), day(2), day(4), day(5), day(6));
    const html = await render({ layanan: "facial-oksigen", cabang: "kemang" });
    expect(html).toContain(`name="tanggal" value="${day(1)}"`);
    expect([...html.matchAll(/<li><a href="[^"]*tanggal=(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1])).toEqual([day(2), day(4), day(5)]);
    expect(html).toContain(dayLabel(day(1)));
    expect([...html.matchAll(/<h3[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(["Pagi", "Sore"]);
    expect(slotsOn).toHaveBeenCalledTimes(7);
  });

  it("a chosen full date stays chosen and offers the free ones; a past or impossible date is not used", async () => {
    freeOn(day(3));
    const html = await render({ layanan: "facial-oksigen", cabang: "kemang", tanggal: day(1) });
    expect(html).toContain(`Belum ada waktu kosong di Kemang pada ${dayLabel(day(1))}`);
    expect(html).toContain(`tanggal=${day(3)}`);
    for (const tanggal of ["2020-01-01", "2026-99-99"]) expect(await render({ layanan: "facial-oksigen", cabang: "kemang", tanggal })).toContain(`name="tanggal" value="${day(3)}"`);
  });

  it("a week without a free time: seven reads, the next week as a link and WhatsApp inside the card", async () => {
    const html = await render({ layanan: "facial-oksigen", cabang: "dago" });
    expect(slotsOn).toHaveBeenCalledTimes(7);
    expect(html).toContain(`tanggal=${addDays(todayIn("Asia/Makassar"), 7)}`);
    expect(html).toContain("Lihat minggu berikutnya");
    expect(html).toContain("Belum ada waktu kosong di Dago dari");
    expect(html).not.toContain("belum dibuka");
    expect(html.match(/wa\.me\/6281298765432/g)).toHaveLength(2);
    expect(html).not.toContain(">Lanjut<");
  });

  it("far ahead it says that booking may not be open yet, and past the widest window (90 days) no next week is offered", async () => {
    // counted from the day of the branch: from 23.00 WIB on it is tomorrow there
    const at = (n: number) => render({ layanan: "facial-oksigen", cabang: "dago", tanggal: addDays(todayIn("Asia/Makassar"), n) });
    expect(await at(84)).toContain("Janji online mungkin belum dibuka untuk tanggal sejauh ini.");
    expect((await at(83)).includes("Lihat minggu berikutnya")).toBe(true); // day 90 is the last one a clinic can open
    expect(await at(84)).not.toContain("Lihat minggu berikutnya");
  });

  it("the times name their branch, and a requested doctor opens a branch where that doctor practises", async () => {
    freeOn(day(1));
    expect(await render({ layanan: "facial-oksigen", cabang: "kemang" })).toMatch(/<span class="block">Kemang<\/span>/);
    const html = await render({ layanan: "facial-oksigen", dokter: "dr-sari" });
    expect(slotsOn.mock.calls.at(-1)![1]).toMatchObject({ branchSlug: "dago", doctorSlug: "dr-sari" });
    expect(html).toContain("dengan dr. Sari");
    expect(await render({ dokter: "dr-sari" })).toMatch(/name="cabang" value="dago"\/><input type="hidden" name="dokter" value="dr-sari"/);
  });

  it("steps 3 and 4 show the choice with a way back that keeps it; a broken time never reaches step 3", async () => {
    const mulai = "2026-12-10T03:15:00Z";
    const step3 = await render({ langkah: "3", layanan: "facial-oksigen", cabang: "kemang", tanggal: day(2), mulai });
    expect(step3).toContain("Kamis, 10 Desember 2026, 10.15 WIB");
    expect(step3).toMatch(new RegExp(`langkah=2&amp;layanan=facial-oksigen&amp;cabang=kemang&amp;tanggal=${day(2)}&amp;mulai=2026-12-10T03%3A15%3A00Z`));
    request.mockResolvedValueOnce({ state: "otp_sent" });
    const res = await OTP(req("/api/v1/public/booking/otp", { ...kept, mulai, nama: "Pasien Sintetis", hp: "081234567890", lahir_hari: "15", lahir_bulan: "1", lahir_tahun: "1990", jenis_kelamin: "female" }));
    expect(request.mock.calls[0][1]).toMatchObject({ birthDate: "1990-01-15" });
    for (const c of res.cookies.getAll()) cookieJar.set(c.name, c.value);
    const step4 = await render(q(res));
    expect(step4).toContain("Masukkan kode OTP");
    expect(step4).toContain("Kamis, 10 Desember 2026, 10.15 WIB");
    expect(await render({ langkah: "3", layanan: "facial-oksigen", cabang: "kemang", mulai: "2026-99-99T99:99:99Z" })).toContain("Pilih waktu kunjungan");
  });
});

describe("bookingChoices", () => {
  it("keeps opaque slugs, the date and the slot only; drops forged values; normalises the source", () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ layanan: "Facial-Oksigen", cabang: "kemang<x>", dokter: "dr-sari", tanggal: "10-12-2026", mulai: "2026-12-10T03:00:00Z", sumber: "evil", nama: "Pasien Sintetis" })) f.set(k, v);
    expect(Object.fromEntries(new URLSearchParams(bookingChoices(f)))).toEqual({ layanan: "facial-oksigen", dokter: "dr-sari", mulai: "2026-12-10T03:00:00Z", sumber: "situs" });
    expect(Object.fromEntries(new URLSearchParams(bookingChoices(f, ["dokter"])))).toEqual({ dokter: "dr-sari", sumber: "situs" });
    expect(bookingChoices(null)).toBe("sumber=situs");
  });
});

describe("VW-10: the price and the doctor on the booking page", () => {
  type T = import("../../src/modules/public-site/booking/model").PublishedBookingCatalog["treatments"][number];
  const base: T = { slug: "facial-oksigen", name: "Facial Oksigen", durationMin: 30, dpRequired: false, dpAmount: null, branchSlugs: ["kemang", "dago"] };
  const pub = (t: Partial<T>) => ({
    doctors: [{ slug: "dr-sari", name: "dr. Sari", branchSlugs: ["dago"] }, { slug: "dr-tono", name: "dr. Tono", branchSlugs: ["kemang", "dago"] }], treatments: [{ ...base, ...t }],
    branches: [["kemang", "Kemang"], ["dago", "Dago"]].map(([slug, name]) => ({ slug, name, timezone: "Asia/Jakarta", whatsapp: null, dpBooking: false, dpCutoffHours: 24 })),
  });
  const show = async (step: 1 | 2, t: Partial<T>, o: { cabang?: string; dokter?: string; slots?: { startsAt: string; localTime: string }[]; doctorGone?: string } = {}) => {
    const { BookingView } = await import("../../src/app/(public)/[slug]/booking/view");
    const { prefill } = await import("../../src/modules/public-site/booking/model");
    const catalog = pub(t);
    const pf = prefill({ layanan: step === 2 ? "facial-oksigen" : "", cabang: o.cabang, dokter: o.dokter }, catalog);
    return renderToStaticMarkup(BookingView({ brand: "Klinik Alpha", whatsapp: null, catalog, prefill: pf, step, chosenDate: "2027-01-04", minDate: "2027-01-01", chosenSlot: null, scan: { from: "2027-01-04", until: "2027-01-10" },
      nextDates: [], slots: o.slots ?? [], doctorGone: o.doctorGone, maskedPhone: null, wa: null, state: { kind: "ready" }, actions: { step1: "/booking", step2: "/booking", step3: "/x", step4: "/y", resend: "/z" } } as never) as never);
  };
  it("step 1 names the published price, 'Mulai' when branches differ, and nothing at all when prices are not published", async () => {
    expect(await show(1, { prices: [{ branchSlug: "kemang", amount: 350_000 }, { branchSlug: "dago", amount: 350_000 }] })).toMatch(/>Rp350\.000/);
    expect(await show(1, { prices: [{ branchSlug: "kemang", amount: 400_000 }, { branchSlug: "dago", amount: 350_000 }] })).toContain("Mulai Rp350.000");
    for (const none of [{}, { prices: [] }]) expect(await show(1, none)).not.toMatch(/Rp|Harga|Mulai/);
  });
  it("step 2 offers Siapa saja and the doctors who do this treatment, as a plain form field", async () => {
    const html = await show(2, { doctors: [{ slug: "dr-sari", branchSlugs: ["dago"] }], prices: [{ branchSlug: "kemang", amount: 400_000 }, { branchSlug: "dago", amount: 350_000 }] }, { cabang: "dago", dokter: "dr-sari" });
    expect(html).toMatch(/<select[^>]*name="dokter"/);
    expect(html).toContain('<option value="">Siapa saja</option>');
    expect(html).toMatch(/<option value="dr-sari" selected="">dr\. Sari \(Dago\)<\/option>/);
    expect(html).not.toContain("dr. Tono"); // published, but does not do this treatment
    expect(html.match(/name="dokter"/g)).toHaveLength(1 + (html.includes('type="hidden" name="dokter"') ? 1 : 0));
    expect(html).toContain("Rp350.000"); // the price of the chosen branch
    expect(await show(2, { doctors: [] }, { cabang: "dago" })).not.toMatch(/<select[^>]*name="dokter"/);
  });
  it("no free time with this doctor: the way to anybody on duty; a doctor who does not do it here is named, never swapped in silence", async () => {
    const html = await show(2, { doctors: [{ slug: "dr-sari", branchSlugs: ["dago"] }] }, { cabang: "dago", dokter: "dr-sari" });
    expect(html).toContain("Belum ada waktu kosong dengan dr. Sari di Dago");
    const href = /<a href="([^"]+)"[^>]*>Lihat waktu dengan siapa saja/.exec(html)![1];
    expect(href).not.toContain("dokter=");
    const { prefill } = await import("../../src/modules/public-site/booking/model");
    const c = pub({ doctors: [{ slug: "dr-sari", branchSlugs: ["dago"] }] });
    expect(prefill({ layanan: "facial-oksigen", cabang: "kemang", dokter: "dr-sari" }, c)).toMatchObject({ branchSlug: "kemang", doctorSlug: null });
    expect(prefill({ layanan: "facial-oksigen", dokter: "dr-tono" }, c).doctorSlug).toBeNull();
    expect(await show(2, { doctors: [] }, { cabang: "kemang", doctorGone: "dr. Sari" })).toContain("dr. Sari tidak menerima layanan ini di Kemang.");
  });
});

describe("what the steps say before anything goes wrong (A8)", () => {
  const show = async (query: Record<string, string>) =>
    renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(query) }));
  it("step 2 offers no date past the widest window", async () => {
    const html = await show({ langkah: "2", layanan: "facial-oksigen", cabang: "dago" });
    expect(html.match(/<input[^>]*name="tanggal"[^>]*>/)?.[0]).toContain(`max="${addDays(todayIn("Asia/Makassar"), 90)}"`);
  });
  it("step 2 starts from the chosen branch's own date after midnight in WITA, never Jakarta's yesterday", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-24T16:30:00Z")); // 23:30 WIB (24 Dec) / 00:30 WITA (25 Dec)
      const wita = await show({ langkah: "2", layanan: "facial-oksigen", cabang: "dago" });
      expect(wita.match(/<input[^>]*name="tanggal"[^>]*>/)?.[0]).toContain('min="2026-12-25"');
      expect(wita.match(/<input[^>]*name="tanggal"[^>]*>/)?.[0]).toContain('max="2027-03-25"');
      expect(slotsOn.mock.calls.map((c) => c[1].date)[0]).toBe("2026-12-25");
      slotsOn.mockClear();
      const wib = await show({ langkah: "2", layanan: "facial-oksigen", cabang: "kemang" });
      expect(wib.match(/<input[^>]*name="tanggal"[^>]*>/)?.[0]).toContain('min="2026-12-24"');
      expect(slotsOn.mock.calls.map((c) => c[1].date)[0]).toBe("2026-12-24");
    } finally {
      vi.useRealTimers();
    }
  });
  it("step 4 says how long to wait beside Kirim Ulang Kode", async () => {
    cookieJar.set("__Host-cd_pub_booking_intent", "synthetic-intent-token");
    expect(await show({ langkah: "4", ...mine })).toContain("Kode belum masuk? Tunggu 1 menit");
  });
  it("a closed clinic reads like an address that does not exist", () => {
    expect(notFoundBody("booking")).toContain(NEUTRAL.title);
    expect(notFoundBody("booking")).toContain(NEUTRAL.body);
  });
});
