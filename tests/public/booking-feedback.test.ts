// HYG-AUDIT-48 /[slug]/booking feedback, by behaviour, without a database (the booking db module is mocked):
// - "Kirim Ulang Kode" answers step 4 with a "kode_baru" notice, the treatment/branch/doctor/date kept, and the masked-number cookie
//   re-signed (only the mask, never the number); an unknown intent starts over at step 1 with a message (no bare 404).
// - "Konfirmasi Jadwal" on a slot taken in the meantime returns to step 2 with the treatment, branch, doctor and date.
// - bookingChoices keeps only opaque slugs, the date and the slot, and normalises the source.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const resend = vi.hoisted(() => vi.fn());
const verify = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/public-site/booking/db", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/public-site/booking/db")>()),
  resendPublicBookingOtp: resend,
  verifyPublicBookingOtpAndBook: verify,
}));
const { POST: OTP } = await import("../../src/app/api/v1/public/booking/otp/route");
const { POST: VERIFY } = await import("../../src/app/api/v1/public/booking/verify/route");
const { maskBookingPhone, verifyBookingCookiePayload } = await import("../../src/modules/public-site/booking/db");
const { bookingChoices } = await import("../../src/app/(public)/[slug]/booking/model");

beforeEach(() => {
  resend.mockReset();
  verify.mockReset();
  process.env.DEPLOY_ENV = "local";
});

const kept = { layanan: "facial-oksigen", cabang: "kemang", dokter: "dr-sari", tanggal: "2026-12-10", sumber: "situs-dokter" };
const req = (path: string, fields: Record<string, string>, cookie = "cd_pub_booking_intent=synthetic-intent-token") => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return new NextRequest(`http://booking.test.local${path}`, {
    method: "POST",
    headers: { host: "booking.test.local", origin: "http://booking.test.local", cookie },
    body: fd,
  });
};
const q = (res: Response) => {
  const loc = res.headers.get("location") ?? "";
  expect(loc).toMatch(/^\/klinik-alpha\/booking\?/);
  return Object.fromEntries(new URL(loc, "http://booking.test.local").searchParams);
};

describe("Kirim Ulang Kode (HYG-AUDIT-48)", () => {
  it("answers step 4 with the new-code notice and the choices, and re-signs the masked number", async () => {
    resend.mockResolvedValueOnce({ state: "otp_sent", expiresAt: "2026-12-10T03:05:00Z", resendCount: 1, maskedPhone: maskBookingPhone("+6281234567890") });
    const res = await OTP(req("/api/v1/public/booking/otp?slug=klinik-alpha&ulang=1", { ...kept, mulai: "2026-12-10T03:00:00.000Z" }));
    expect(res.status).toBe(303);
    expect(q(res)).toEqual({ langkah: "4", info: "kode_baru", ...kept });
    const mask = res.cookies.get("cd_pub_booking_mask")?.value;
    const payload = verifyBookingCookiePayload<{ slug: string; maskedPhone: string; exp: number }>(mask);
    expect(payload).toMatchObject({ slug: "klinik-alpha", maskedPhone: "+62812••••890" });
    expect(payload!.maskedPhone).toMatch(/^\+62\d{3}••••\d{3}$/); // the page's own check (page.tsx)
    expect(mask).not.toContain("4567");
    expect(res.cookies.get("cd_pub_booking_intent")?.value).toBe("synthetic-intent-token");
  });

  it("an unknown intent starts over at step 1 with a message and clears the cookies", async () => {
    resend.mockResolvedValueOnce({ state: "not_found" });
    const res = await OTP(req("/api/v1/public/booking/otp?slug=klinik-alpha&ulang=1", kept));
    expect(res.status).toBe(303);
    expect(q(res)).toEqual({ langkah: "1", galat: "tidak_tersedia" });
    expect(res.cookies.get("cd_pub_booking_intent")?.value).toBe("");
  });

  it("a failed send keeps step 4 and the choices", async () => {
    resend.mockResolvedValueOnce({ state: "send_failed" });
    expect(q(await OTP(req("/api/v1/public/booking/otp?slug=klinik-alpha&ulang=1", kept)))).toEqual({ langkah: "4", galat: "kirim_gagal", ...kept });
  });
});

describe("Konfirmasi Jadwal on a taken slot (HYG-AUDIT-48)", () => {
  it("returns to step 2 with the treatment, branch, doctor and date", async () => {
    verify.mockRejectedValueOnce(new Error("ERR_VERSION_CONFLICT: slot_taken"));
    const res = await VERIFY(req("/api/v1/public/booking/verify?slug=klinik-alpha", { ...kept, kode: "123456" }));
    expect(res.status).toBe(303);
    expect(q(res)).toEqual({ langkah: "2", galat: "slot_penuh", ...kept });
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
