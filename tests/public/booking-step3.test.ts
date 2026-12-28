// HYG-AUDIT-22 /[slug]/booking step 3 feedback: every refusal of "Kirim Kode" that happens before the OTP is sent returns to step 3
// (or step 2 for a taken slot) with the patient's choices (treatment, branch, doctor, date, slot, source) so the page renders the same
// step again, with a message. The Location stays relative (HYG-AUDIT-2 R-1), the response is the uniform 303 with the no-store
// headers, and the personal data (name, phone, birth date, sex) never reaches the URL. The refusals here happen before any database
// call; the page side (step 3 kept when layanan, cabang and mulai are valid) is page.tsx's existing rule.
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => (await import("./clinic-host")).hostDb(["klinik-alpha"])) }));
const { POST } = await import("../../src/app/api/v1/public/booking/otp/route");
const { BOOKING_COOKIES, verifyBookingCookiePayload } = await import("../../src/modules/public-site/booking/db");
const { typedKey, WRONG_TEXT, wrongFields } = await import("../../src/modules/public-site/booking/model");
const { BookingView } = await import("../../src/app/(public)/[slug]/booking/view");
type BookingViewProps = Parameters<typeof BookingView>[0];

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
  return POST(new NextRequest("http://klinik-alpha.klinik.localhost:3000/api/v1/public/booking/otp", {
    method: "POST",
    headers: { host: "klinik-alpha.klinik.localhost:3000", origin: "http://klinik-alpha.klinik.localhost:3000" },
    body: fd,
  }));
};
const choices = { layanan: "facial-oksigen", cabang: "kemang", dokter: "dr-sari", tanggal: "2026-12-10", mulai: SLOT, sumber: "situs-perawatan" };
const personal = { nama: "Pasien Sintetis", hp: "081234567890", lahir_hari: "17", lahir_bulan: "8", lahir_tahun: "1990", jenis_kelamin: "female" };
const params = (res: Response) => {
  const loc = res.headers.get("location") ?? "";
  expect(loc).toMatch(/^\/booking\?/); // relative (R-1)
  return new URL(loc, "http://klinik-alpha.klinik.localhost:3000").searchParams;
};

describe("what was typed survives a refusal (A4 F17)", () => {
  const kept = (res: Response) => {
    const c = res.headers.getSetCookie().find((x) => x.startsWith(`${BOOKING_COOKIES.form}=`));
    return c ? { flags: c, data: verifyBookingCookiePayload<Record<string, string>>(decodeURIComponent(c.slice(c.indexOf("=") + 1, c.indexOf(";")))) } : null;
  };
  it("a wrong phone number keeps all fields, for five minutes, in an HttpOnly cookie tied to the choice", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    const res = await post({ ...choices, ...personal, hp: "12345", promo: "ya" });
    const k = kept(res)!;
    expect(k.data).toMatchObject({ ...personal, hp: "12345", promo: "ya", slug: "klinik-alpha", untuk: typedKey(params(res)) });
    expect(k.flags).toMatch(/HttpOnly/i); expect(k.flags).toMatch(/Secure/i); expect(k.flags).toMatch(/Max-Age=300/i);
    expect(typedKey(params(res))).toBe(`facial-oksigen|kemang|${SLOT}`);
  });
  it("a wrong birth date and a failed security check keep them too; a long value is cut", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    expect(kept(await post({ ...choices, ...personal, lahir_bulan: "2", lahir_hari: "31" }))?.data).toMatchObject({ nama: personal.nama, lahir_hari: "31" });
    expect(kept(await post({ ...choices, ...personal, nama: "x".repeat(5000) }))?.data?.nama).toHaveLength(120);
    process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret-never-called";
    expect(kept(await post({ ...choices, ...personal }))?.data).toMatchObject(personal);
  });
  const draw = (over: object) => renderToStaticMarkup(createElement(BookingView, {
    brand: "Klinik Alpha", whatsapp: null, catalog: { slug: "klinik-alpha", brand: "Klinik Alpha", treatments: [], branches: [], doctors: [{ slug: "dr-sari", name: "dr. Sari", branchSlugs: ["kemang"], treatmentSlugs: [] }] },
    prefill: { treatmentSlug: "facial-oksigen", branchSlug: "kemang", doctorSlug: "dr-sari", source: "situs" }, step: 3, chosenDate: "2026-12-10", minDate: "2026-12-09", chosenSlot: SLOT, scan: { from: "2026-12-10", until: "2026-12-16" },
    nextDates: [], slots: [], maskedPhone: null, wa: { kind: "none" }, actions: { step1: "/", step2: "/", step3: "/", step4: "/", resend: "/" }, state: { kind: "error", message: "x", retryHref: "/" }, privacyHref: "/", ...over,
  } as unknown as BookingViewProps));
  it("only the wrong field is marked, with its own sentence, and gets the focus (S-booking-2)", () => {
    const html = draw({ wrong: ["hp"], typed: { ...personal, hp: "123" } });
    const input = (name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? "";
    expect(input("hp")).toMatch(/aria-invalid="true"/);
    expect(input("hp")).toMatch(/autofocus/i);
    expect(input("hp")).toMatch(/aria-describedby="[^"]*salah-hp/);
    expect(html).toContain(WRONG_TEXT.hp);
    expect(input("nama")).not.toMatch(/aria-invalid="/);
    for (const other of ["nama", "lahir", "jenis_kelamin"] as const) expect(html).not.toContain(WRONG_TEXT[other]);
  });
  it("step 1 says which doctor was chosen on the page before, and how to take another (S-booking-3)", () => {
    const html = draw({ step: 1, state: { kind: "ready" } });
    expect(html.replace(/<[^>]+>/g, "")).toContain("Dengan dr. Sari");
    expect(html).toContain("Siapa saja");
    expect(draw({ step: 1, state: { kind: "ready" }, prefill: { treatmentSlug: null, branchSlug: null, doctorSlug: null, source: "situs" } })).not.toContain("Siapa saja");
  });
  it("step 3 draws them back in", () => {
    const html = renderToStaticMarkup(createElement(BookingView, {
      brand: "Klinik Alpha", whatsapp: null, catalog: { slug: "klinik-alpha", brand: "Klinik Alpha", treatments: [], branches: [], doctors: [] }, prefill: { treatmentSlug: "facial-oksigen", branchSlug: "kemang", doctorSlug: null, source: "situs" },
      step: 3, chosenDate: "2026-12-10", minDate: "2026-12-09", chosenSlot: SLOT, scan: { from: "2026-12-10", until: "2026-12-16" }, nextDates: [], slots: [], maskedPhone: null, wa: { kind: "none" },
      actions: { step1: "/", step2: "/", step3: "/", step4: "/", resend: "/" }, state: { kind: "error", message: "x", retryHref: "/" }, privacyHref: "/", typed: { ...personal, promo: "ya" },
    } as unknown as BookingViewProps));
    const input = (name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? "";
    for (const k of ["nama", "hp"] as const) expect(input(k), k).toContain(`value="${personal[k]}"`);
    // day and year are chosen from lists, back to the oldest year the table takes
    for (const k of ["lahir_hari", "lahir_tahun"] as const) expect(html.match(new RegExp(`<select[^>]*name="${k}".*?</select>`))?.[0], k).toContain(`<option selected="">${personal[k]}</option>`);
    expect(html).toContain("<option>1900</option>");
    expect(input("promo")).toContain("checked");
    expect(html).toMatch(/<option value="8" selected="">/);
    expect(html).toMatch(/<option value="female" selected="">/);
  });
});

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

  it("each wrong field is named by its own code, several together, never its value (S-booking-2)", async () => {
    delete process.env.TURNSTILE_SECRET_KEY; // non-production without a secret: verification passes
    const cases = [[{ hp: "12345" }, "hp"], [{ nama: "A" }, "nama"], [{ jenis_kelamin: "" }, "jenis_kelamin"], [{ nama: "", hp: "1", lahir_hari: "31", lahir_bulan: "2" }, "nama-hp-lahir"]] as const;
    for (const [wrong, galat] of cases) expect(Object.fromEntries(params(await post({ ...choices, ...personal, ...wrong }))), galat).toEqual({ langkah: "3", galat, ...choices });
    expect(wrongFields("nama-hp-lahir")).toEqual(["nama", "hp", "lahir"]);
    for (const other of ["tidak_tersedia", "nama-<b>", ""]) expect(wrongFields(other), other).toEqual([]);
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
