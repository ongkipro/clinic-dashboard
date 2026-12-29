// B1, BA-01, BA-06: /booking while no code can be sent. The page says so before anything is typed; somebody in the middle keeps what was typed.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
const site = vi.hoisted(() => ({ branches: true, whatsapp: "+6281298765432" as string | null }));
const slotsOn = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined) }) }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("../../src/modules/public-site", () => ({
  resolvePublicSiteBySlug: async () => ({
    state: "published", look: { mood: "tenang", accent: "#0A6E86" }, licences: {},
    dto: { brand: "Klinik Alpha", slug: "klinik-alpha", sections: { treatments: true, branches: site.branches, doctors: false }, treatments: [], branches: [
      { slug: "kemang", name: "Kemang", address: "Jl. Kemang Raya 1", city: "Jakarta", timezone: "Asia/Jakarta", mapUrl: null, whatsapp: null, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "09:00", closes: "18:00" })), closures: [] },
      { slug: "dago", name: "Dago", address: "Jl. Dago 2", city: "Bandung", timezone: "Asia/Jakarta", mapUrl: null, whatsapp: null, hours: [], closures: [] },
    ] },
  }),
}));
vi.mock("../../src/app/(public)/[slug]/_shared", async (orig) => ({ ...(await orig<object>()), FixedPage: ({ children }: { children: unknown }) => children }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => (await import("./clinic-host")).hostDb(["klinik-alpha"])) }));
vi.mock("../../src/modules/public-site/booking/db", async (orig) => ({
  ...(await orig<object>()),
  getPublicBookingCatalog: async () => ({
    state: "open", slug: "klinik-alpha", brand: "Klinik Alpha", doctors: [],
    treatments: [{ slug: "facial-oksigen", name: "Facial Oksigen", durationMin: 30, dpRequired: false, dpAmount: null, branchSlugs: ["kemang", "dago"] }],
    branches: [["kemang", "Kemang"], ["dago", "Dago"]].map(([slug, name]) => ({ slug, name, timezone: "Asia/Jakarta", whatsapp: site.whatsapp, dpBooking: false, dpCutoffHours: 24 })),
  }),
  getPublicBookingSlots: slotsOn,
}));
const { default: Page } = await import("../../src/app/(public)/[slug]/booking/page");
const { BOOKING_COOKIES, publicBookingIntentRef, signBookingCookiePayload } = await import("../../src/modules/public-site/booking/db");
const { phoneLink, typedKey } = await import("../../src/modules/public-site/booking/model");
const { setWhatsappConfigForTests } = await import("../../src/modules/messaging/cloud/config");

const open = async (query: Record<string, string> = {}) => renderToStaticMarkup(await Page({ params: Promise.resolve({ slug: "klinik-alpha" }), searchParams: Promise.resolve(query) }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const step3 = { langkah: "3", layanan: "facial-oksigen", cabang: "dago", tanggal: "2027-01-04", mulai: "2027-01-04T03:00:00Z" };
const closed = () => {
  vi.stubEnv("DEPLOY_ENV", "production");
  vi.stubEnv("TRUSTED_IP_HEADER", "x-real-ip");
  vi.stubEnv("TURNSTILE_SITE_KEY", "site-key");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "dummy-secret");
};
const keepTyped = () => jar.set(BOOKING_COOKIES.form, signBookingCookiePayload({ nama: "Pasien Sintetis", hp: "081234567890", slug: "klinik-alpha", untuk: typedKey(new URLSearchParams(step3)), exp: Math.floor(Date.now() / 1000) + 300 }));

beforeEach(() => {
  jar.clear();
  Object.assign(site, { branches: true, whatsapp: "+6281298765432" });
  slotsOn.mockReset().mockResolvedValue({ state: "open", slots: [{ startsAt: "2027-01-04T03:00:00Z", localTime: "10:00" }] });
  vi.stubEnv("DEPLOY_ENV", "local");
  vi.stubEnv("PUBLIC_BOOKING_HMAC_SECRET", "synthetic-hmac-secret-value");
  setWhatsappConfigForTests(null);
});
afterEach(() => { vi.unstubAllEnvs(); setWhatsappConfigForTests(undefined); });

describe("booking that cannot send a code", () => {
  it("says so on every way in, asks for nothing and reads no times", async () => {
    closed();
    for (const q of [{}, { layanan: "facial-oksigen" }, { langkah: "2", layanan: "facial-oksigen", cabang: "kemang" }, step3] as Record<string, string>[]) {
      const html = await open(q);
      expect(html).toContain('data-booking="closed"');
      expect(text(html)).toContain("Booking online Klinik Alpha belum dibuka.");
      expect(html).not.toMatch(/<(?:form|input|select)/);
    }
    expect(slotsOn).not.toHaveBeenCalled();
  });
  it("the branch she came for stands first, with address, hours and WhatsApp as the one main button; the message names no treatment", async () => {
    closed();
    const html = await open({ layanan: "facial-oksigen", cabang: "dago" });
    expect([...html.matchAll(/<h2[^>]*>([^<]+)/g)].map((m) => m[1])).toEqual(["Dago", "Kemang"]);
    expect(html.match(/>Buat Janji lewat WhatsApp</g)).toHaveLength(2);
    const buttons = [...html.matchAll(/<a [^>]*class="([^"]*)"[^>]*>Buat Janji lewat WhatsApp</g)].map((m) => m[1].split(" ").includes("bg-primary"));
    expect(buttons).toEqual([true, false]);
    expect(text(html)).toMatch(/Jl\. Dago 2/);
    expect(text(html)).toMatch(/Jl\. Kemang Raya 1 Buka hari ini 09\.00 sampai 18\.00 WIB/);
    expect(decodeURIComponent(html)).not.toContain("Facial");
  });
  it("a number that is no WhatsApp number is a telephone link; without a number the address stands alone; hidden addresses stay hidden", async () => {
    closed();
    site.whatsapp = "(021) 555-0101";
    expect(await open()).toContain('href="tel:0215550101"');
    site.whatsapp = null;
    const none = await open();
    expect(none).not.toMatch(/tel:|wa\.me/);
    expect(text(none)).toContain("datang langsung ke klinik");
    site.branches = false;
    expect(await open()).not.toMatch(/Jl\. |Buka hari ini/);
    expect(phoneLink("tidak ada")).toBeNull();
  });
  it("somebody whose code did not go out keeps what was typed and gets the clinic's WhatsApp, with no way that throws it away", async () => {
    closed();
    keepTyped();
    const html = await open({ ...step3, galat: "kirim_gagal" });
    expect(html).toContain('value="Pasien Sintetis"');
    expect(text(html)).toContain("jadi janji ini belum dibuat. Hubungi klinik untuk membuat janji. Isian Anda masih ada di bawah.");
    expect(html).toMatch(/role="alert"[\s\S]*wa\.me\/6281298765432[\s\S]*name="nama"/);
    expect(html).not.toContain("Ulangi dari awal");
  });
  it("somebody who already has a code can still enter it", async () => {
    closed();
    jar.set(BOOKING_COOKIES.intent, "synthetic-intent-token");
    expect(await open({ ...step3, langkah: "4", intent: publicBookingIntentRef("synthetic-intent-token") })).toContain("Masukkan kode OTP");
  });
});

describe("booking that is open", () => {
  it("a failed send while open keeps the form too and says to try again or ask the clinic", async () => {
    keepTyped();
    const html = await open({ ...step3, galat: "kirim_gagal" });
    expect(html).toContain('value="Pasien Sintetis"');
    expect(text(html)).toContain("Coba lagi beberapa saat, atau hubungi klinik. Isian Anda masih ada di bawah.");
    expect(html).toMatch(/role="alert"[\s\S]*wa\.me/);
  });
  it("every step has a way back that keeps the choices (BA-06)", async () => {
    const back = (html: string) => /<a href="([^"]+)"[^>]*>(?:<svg[\s\S]*?<\/svg>)Kembali ke ([^<]+)</.exec(html)?.slice(1).map((x) => x.replaceAll("&amp;", "&"));
    expect(back(await open())).toEqual(["/", "Beranda"]);
    expect(back(await open({ layanan: "facial-oksigen", cabang: "dago" }))).toEqual(["/booking?langkah=1&layanan=facial-oksigen&cabang=dago&sumber=situs", "Layanan"]);
    const from3 = back(await open(step3))!;
    expect(from3[0]).toContain("langkah=2&layanan=facial-oksigen&cabang=dago&tanggal=2027-01-04&mulai=2027-01-04T03%3A00%3A00Z");
    jar.set(BOOKING_COOKIES.intent, "synthetic-intent-token");
    const from4 = back(await open({ ...step3, langkah: "4", intent: publicBookingIntentRef("synthetic-intent-token") }))!;
    expect([from4[0].includes("langkah=3"), from4[1]]).toEqual([true, "Data Diri"]);
  });
  it("on a phone the Lanjut bar of step 2 is fixed only once a time is ticked (BA-01)", async () => {
    const html = await open({ layanan: "facial-oksigen", cabang: "dago" });
    const bar = /<div class="([^"]*)"><button type="submit"[^>]*>Lanjut/.exec(html)![1].split(" ");
    expect(bar).not.toContain("fixed");
    expect(bar).toContain("max-[699px]:group-has-[[name=mulai]:checked]/jam:fixed");
    expect(html).toMatch(/<form id="jam"[^>]*class="[^"]*group\/jam/);
  });
});
