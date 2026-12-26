// HYG-AUDIT-100 (b): both callers of verifyTurnstile pass the host the request came to, so a token solved on the site is refused by the
// booking OTP route and a token solved on the booking host by the site's Ajukan Demo endpoint (one site key serves both).
// No network and no database: `fetch` is stubbed and a store that is reached throws, which each route reports with its own code.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => (await import("./clinic-host")).hostDb(["klinik-alpha"])) }));
const { POST: postOtp } = await import("../../src/app/api/v1/public/booking/otp/route");
const { POST: postDemo } = await import("../../src/app/api/v1/site/ajukan-demo/route");
const { SITE_PRIVACY_VERSION } = await import("../../src/app/klinikmu/_site");

const BOOKING = "klinik-alpha.klinik.localhost:3000"; // a clinic's own address;
const SITE = "site.test.local";
beforeEach(() => {
  vi.stubEnv("DEPLOY_ENV", "local");
  vi.stubEnv("SITE_HOST", SITE);
  vi.stubEnv("TURNSTILE_SECRET_KEY", "dummy-secret-never-sent-anywhere");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const solvedOn = (hostname: string) => vi.stubGlobal("fetch", async () => Response.json({ success: true, hostname }));

async function booking(): Promise<string | null> {
  const body = new FormData();
  for (const [k, v] of Object.entries({
    layanan: "facial-oksigen", cabang: "kemang", mulai: "2026-12-10T03:00:00.000Z", nama: "Pasien Sintetis", hp: "081234567890",
    lahir_hari: "1", lahir_bulan: "1", lahir_tahun: "1990", jenis_kelamin: "female", "cf-turnstile-response": "tok",
  })) body.set(k, v);
  const res = await postOtp(new NextRequest(`http://${BOOKING}/api/v1/public/booking/otp`, {
    method: "POST", headers: { host: BOOKING, origin: `http://${BOOKING}` }, body,
  }));
  return new URL(res.headers.get("location") ?? "", "http://x").searchParams.get("galat");
}
async function demo(): Promise<string> {
  const body = new URLSearchParams({
    versi: SITE_PRIVACY_VERSION, nama: "Budi Sintetis", peran: "manajer", klinik: "Klinik Sintetis", kota: "Kota Sintetis", cabang: "1",
    whatsapp: "0812 3456 7002", setuju: "ya", "cf-turnstile-response": "tok",
  }).toString();
  const res = await postDemo(new NextRequest(`http://${SITE}/api/v1/site/ajukan-demo`, {
    method: "POST", body,
    headers: {
      host: SITE, origin: `http://${SITE}`, accept: "application/json", "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
    },
  }));
  return (await res.json()).galat;
}

it("a token solved on the other host is refused before anything is stored", async () => {
  solvedOn(SITE);
  expect(await booking()).toBe("verifikasi");
  solvedOn("klinik-alpha.klinik.localhost"); // Turnstile names no port
  expect(await demo()).toBe("verifikasi");
});

it("a token solved on the request's own host passes the check (the stubbed store is then reached)", async () => {
  solvedOn("klinik-alpha.klinik.localhost"); // Turnstile names no port
  expect(await booking()).toBe("tidak_tersedia");
  solvedOn(SITE);
  expect(await demo()).toBe("gagal");
});
