// HYG-AUDIT-22 /[slug]/booking step 3 feedback: every refusal of "Kirim Kode" that happens before the OTP is sent returns to step 3
// (or step 2 for a taken slot) with the patient's choices (treatment, branch, doctor, date, slot, source) so the page renders the same
// step again, with a message. The Location stays relative (HYG-AUDIT-2 R-1), the response is the uniform 303 with the no-store
// headers, and the personal data (name, phone, birth date, sex) never reaches the URL. The refusals here happen before any database
// call; the page side (step 3 kept when layanan, cabang and mulai are valid) is page.tsx's existing rule.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => { throw new Error("database touched"); }) }));
const { POST } = await import("../../src/app/api/v1/public/booking/otp/route");

const SLOT = "2026-12-10T03:00:00.000Z";
const prev = { secret: process.env.TURNSTILE_SECRET_KEY, deploy: process.env.DEPLOY_ENV };
beforeEach(() => { process.env.DEPLOY_ENV = "local"; });
afterEach(() => {
  for (const [k, v] of Object.entries({ TURNSTILE_SECRET_KEY: prev.secret, DEPLOY_ENV: prev.deploy })) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

const post = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return POST(new NextRequest("http://booking.test.local/api/v1/public/booking/otp?slug=klinik-alpha", {
    method: "POST",
    headers: { host: "booking.test.local", origin: "http://booking.test.local" },
    body: fd,
  }));
};
const choices = { layanan: "facial-oksigen", cabang: "kemang", dokter: "dr-sari", tanggal: "2026-12-10", mulai: SLOT, sumber: "situs-perawatan" };
const personal = { nama: "Pasien Sintetis", hp: "081234567890", lahir_hari: "17", lahir_bulan: "8", lahir_tahun: "1990", jenis_kelamin: "female" };
const params = (res: Response) => {
  const loc = res.headers.get("location") ?? "";
  expect(loc).toMatch(/^\/klinik-alpha\/booking\?/); // relative (R-1)
  return new URL(loc, "http://booking.test.local").searchParams;
};

describe("booking step 3 refusals keep the choices (HYG-AUDIT-22)", () => {
  it("a failed security check returns to step 3 with every choice and no personal data", async () => {
    process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret-never-called";
    const res = await post({ ...choices, ...personal });
    expect(res.status).toBe(303);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const q = params(res);
    expect(Object.fromEntries(q)).toEqual({ langkah: "3", galat: "verifikasi", ...choices });
    const loc = res.headers.get("location") ?? "";
    for (const v of [personal.nama, personal.hp, "1990", "female"]) expect(loc).not.toContain(encodeURIComponent(v));
    expect(loc).not.toMatch(/nama|hp=|lahir|jenis_kelamin/);
  });

  it("invalid personal data returns to step 3 with the data message and the choices", async () => {
    delete process.env.TURNSTILE_SECRET_KEY; // non-production without a secret: verification passes
    const q = params(await post({ ...choices, ...personal, hp: "12345" }));
    expect(Object.fromEntries(q)).toEqual({ langkah: "3", galat: "data_diri", ...choices });
  });

  it("a date of birth that is no real day, lies ahead or is too old returns to step 3 with its own message, before the store", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    const cases = [["31", "2", "1990"], ["29", "2", "2023"], ["0", "1", "1990"], ["1", "13", "1990"], ["1", "1", "90"], ["1", "1", "1899"], ["1", "1", "2999"], ["", "", ""], ["1e1", "1", "1990"]];
    for (const [lahir_hari, lahir_bulan, lahir_tahun] of cases) {
      const res = await post({ ...choices, ...personal, lahir_hari, lahir_bulan, lahir_tahun });
      expect(Object.fromEntries(params(res)), `${lahir_hari}-${lahir_bulan}-${lahir_tahun}`).toEqual({ langkah: "3", galat: "lahir", ...choices });
    }
    // a real day (a leap day) passes on to the store, which this file stubs to throw
    expect(params(await post({ ...choices, ...personal, lahir_hari: "29", lahir_bulan: "02", lahir_tahun: "2024" })).get("galat")).toBe("tidak_tersedia");
  });

  it("missing choices answer tidak_tersedia; forged values are dropped, the source normalised", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    const q = params(await post({ ...personal, layanan: "Facial Oksigen<script>", dokter: "dr-sari", mulai: "besok", tanggal: "10-12-2026", sumber: "evil" }));
    expect(Object.fromEntries(q)).toEqual({ langkah: "3", galat: "tidak_tersedia", dokter: "dr-sari", sumber: "situs" });
  });
});
