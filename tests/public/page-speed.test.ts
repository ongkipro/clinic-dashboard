// Public reads, headers and image hints on the way to first paint. Hold one response back instead of racing a wall clock.
import type pg from "pg";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement as el, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signPixelConsentCookie } from "../../src/app/(public)/_pixel-policy";
import { Shot } from "../../src/app/klinikmu/_parts";
import { loadPage, siteInput, type PublishedSite } from "../../src/app/(public)/[slug]/_load";
import { FixedPage } from "../../src/app/(public)/[slug]/_shared";
import PublicBookingPage from "../../src/app/(public)/[slug]/booking/page";
import AftercarePage from "../../src/app/(public)/aftercare/[token]/page";
import { checkPublicImage } from "../../src/modules/public-site/media";
import { normalizeLook } from "../../src/modules/public-site/look";
import { openBooking, patientSite } from "../../src/modules/public-site/patient-head";
import { hostDb } from "./clinic-host";

const {
  doctors, availability, design, siteRead, catalogRead, slotsRead,
  aftercareRead, paymentsRead, onlineRead, get, dbBox,
} = vi.hoisted(() => ({
  doctors: vi.fn(),
  availability: vi.fn(async () => true),
  design: vi.fn(async () => null),
  siteRead: vi.fn(),
  catalogRead: vi.fn(),
  slotsRead: vi.fn(),
  aftercareRead: vi.fn(),
  paymentsRead: vi.fn(async () => []),
  onlineRead: vi.fn(async () => null),
  get: vi.fn(async () => null),
  dbBox: { db: {} as unknown },
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "s".repeat(43) }) }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), connection: async () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => dbBox.db }));
vi.mock("../../src/db/rls/pool", () => ({ openAppPool: async () => dbBox.db }));
vi.mock("../../src/modules/public-site", () => ({ resolvePublicDoctorsBySlug: doctors, resolvePublicSiteBySlug: siteRead }));
vi.mock("../../src/modules/public-site/db", () => ({ resolvePublicSiteBySlug: siteRead }));
vi.mock("../../src/modules/public-site/design", () => ({ siteDesign: design }));
vi.mock("../../src/modules/public-site/booking/open", () => ({ onlineBookingOpen: availability }));
vi.mock("../../src/modules/public-site/booking/db", async (orig) => ({
  ...(await orig<object>()),
  getPublicBookingCatalog: catalogRead,
  getPublicBookingSlots: slotsRead,
}));
vi.mock("../../src/modules/crm/aftercare/aftercare", async (orig) => ({
  ...(await orig<object>()),
  aftercarePage: aftercareRead,
}));
vi.mock("../../src/modules/crm/patient-page/page", async (orig) => ({
  ...(await orig<object>()),
  payments: paymentsRead,
}));
vi.mock("../../src/modules/clinical/online/checks", async (orig) => ({
  ...(await orig<object>()),
  onlineState: onlineRead,
}));
vi.mock("../../src/lib/object-store", () => ({ configuredObjects: () => ({ os: { get } }) }));

const logo = Buffer.alloc(200_000);
const hash = createHash("sha256").update(logo).digest("hex");
const site = {
  state: "published", look: normalizeLook(null, "#0A6E86"), licences: {},
  metaPixelId: "1234567890", gaMeasurementId: null, pixelConfigRevision: 1,
  dto: {
    slug: "senja", brand: "Senja", oneLine: "Klinik.", legalPages: {},
    branches: [{ slug: "dago", name: "Cabang Dago", city: "Bandung", timezone: "Asia/Jakarta", address: "Jl. Dago 1", mapUrl: null, whatsapp: "+6281234567890", hours: [], closures: [] }],
    treatments: [],
    sections: { doctors: true, branches: true, treatments: true },
    logo: `/media/public/senja/${hash}.png`,
  },
} as unknown as PublishedSite;

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  doctors.mockReset(); doctors.mockResolvedValue([]);
  availability.mockReset(); availability.mockResolvedValue(true);
  design.mockReset(); design.mockResolvedValue(null);
  siteRead.mockReset(); siteRead.mockResolvedValue(site);
  catalogRead.mockReset(); catalogRead.mockResolvedValue({
    state: "open", slug: "senja", brand: "Senja",
    branches: [{ slug: "dago", name: "Cabang Dago", timezone: "Asia/Jakarta", whatsapp: "+6281234567890", dpBooking: false }],
    treatments: [{ slug: "facial", name: "Facial", durationMin: 45, branchSlugs: ["dago"], dpRequired: false, dpAmount: null, dpNewOnly: false, tariff: { kind: "consult", text: "Konsultasi" }, branchTariffs: [] }],
    doctors: [],
  });
  slotsRead.mockReset(); slotsRead.mockResolvedValue({ state: "open", date: "2099-01-01", timezone: "Asia/Jakarta", slots: [] });
  aftercareRead.mockReset();
  paymentsRead.mockReset(); paymentsRead.mockResolvedValue([]);
  onlineRead.mockReset(); onlineRead.mockResolvedValue(null);
  get.mockReset(); get.mockResolvedValue(null);
  dbBox.db = hostDb(["senja"]);
});

describe("clinic site parallel reads and booking frame", () => {
  it("starts booking availability while the public doctors are still pending", async () => {
    let release!: () => void;
    doctors.mockReturnValueOnce(new Promise((resolve) => { release = () => resolve([]); }));
    const result = siteInput(site);
    await tick();
    const started = availability.mock.calls.length;
    release();
    expect(await result).toMatchObject({ doctors: [], bookingOpen: true });
    expect(started).toBe(1);
  });

  it("starts the custom design lookup alongside siteInput in loadPage", async () => {
    let release!: () => void;
    doctors.mockReturnValueOnce(new Promise((resolve) => { release = () => resolve([]); }));
    const result = loadPage("senja", { page: "home" });
    await tick();
    const started = design.mock.calls.length;
    release();
    expect(await result).not.toBeNull();
    expect(started).toBe(1);
  });

  it("the booking frame needs no further host lookup; the policy frame still offers booking", async () => {
    const frame = async (kind: "booking" | "legal") => renderToStaticMarkup(await FixedPage({ site, kind, children: "Isi" }));
    expect(await frame("booking")).not.toContain('href="/booking');
    expect(availability).not.toHaveBeenCalled();
    expect(await frame("legal")).toContain('href="/booking');
  });
});

describe("booking page startup reads and 2-wave slot scan", () => {
  it("starts the site read while the booking catalog is still pending", async () => {
    let release!: () => void;
    catalogRead.mockReturnValueOnce(new Promise((resolve) => {
      release = () => resolve({ state: "not_found" });
    }));
    const run = PublicBookingPage({ params: Promise.resolve({ slug: "senja" }), searchParams: Promise.resolve({}) });
    await tick();
    const siteStarted = siteRead.mock.calls.length;
    const openStarted = availability.mock.calls.length;
    release();
    await run;
    expect(siteStarted).toBe(1);
    expect(openStarted).toBe(1);
  });

  it("scans step 2 days in parallel waves instead of 7 sequential queries", async () => {
    const resolvers: (() => void)[] = [];
    let hold = true;
    slotsRead.mockImplementation((_db: unknown, p: { date: string }) => {
      const answer = { state: "open", date: p.date, timezone: "Asia/Jakarta", slots: [{ startsAt: `${p.date}T02:00:00Z`, localTime: "09:00" }] };
      if (!hold) return Promise.resolve(answer);
      return new Promise((resolve) => { resolvers.push(() => resolve(answer)); });
    });
    const run = PublicBookingPage({
      params: Promise.resolve({ slug: "senja" }),
      searchParams: Promise.resolve({ langkah: "2", layanan: "facial", cabang: "dago", tanggal: "2099-01-05" }),
    });
    await tick();
    const wave1 = slotsRead.mock.calls.length;
    hold = false;
    while (resolvers.length) resolvers.shift()!();
    await run;
    // Wave 1 reads 4 days (chosen date + 3 nextDates) concurrently and stops once 4 free days are found.
    expect(wave1).toBe(4);
    expect(slotsRead).toHaveBeenCalledTimes(4);
  });

  it("runs a second parallel wave only when wave 1 found fewer than 4 free days, and stops on not_found", async () => {
    slotsRead.mockImplementation(async (_db: unknown, p: { date: string }) => ({
      state: "open", date: p.date, timezone: "Asia/Jakarta",
      slots: p.date === "2099-01-05" ? [{ startsAt: `${p.date}T02:00:00Z`, localTime: "09:00" }] : [],
    }));
    await PublicBookingPage({
      params: Promise.resolve({ slug: "senja" }),
      searchParams: Promise.resolve({ langkah: "2", layanan: "facial", cabang: "dago", tanggal: "2099-01-05" }),
    });
    expect(slotsRead).toHaveBeenCalledTimes(7);

    slotsRead.mockReset();
    slotsRead.mockResolvedValue({ state: "not_found", slots: [] });
    await PublicBookingPage({
      params: Promise.resolve({ slug: "senja" }),
      searchParams: Promise.resolve({ langkah: "2", layanan: "facial", cabang: "dago", tanggal: "2099-01-05" }),
    });
    expect(slotsRead).toHaveBeenCalledTimes(4);
  });
});

describe("patient page logos and parallel reads", () => {
  it("skips the object download when a published logo cannot fit in the patient page", async () => {
    const db = hostDb(["senja"], () => ({ rows: [{
      size_bytes: 200_001, content: null, content_type: "image/png", object_key: `tenants/00000000-0000-0000-0000-000000000001/public-media/${hash}`,
    }] })) as unknown as pg.Pool;
    expect((await patientSite(db, "senja"))?.logo).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it("keeps a verified inline logo at exactly the patient page limit", async () => {
    const db = hostDb(["senja"], () => ({ rows: [{
      size_bytes: logo.length, content: logo, content_type: "image/png", object_key: null,
    }] })) as unknown as pg.Pool;
    expect((await patientSite(db, "senja"))?.logo === `data:image/png;base64,${logo.toString("base64")}`).toBe(true);
  });

  it("runs host lookup concurrently with logo read in patientSite and availability concurrently with catalog in openBooking", async () => {
    let releaseLogo!: () => void;
    let hostAsked = 0;
    const db = {
      query: (sql: string) => {
        if (/public_site_media_get/.test(sql)) {
          return new Promise((resolve) => {
            releaseLogo = () => resolve({ rows: [{ size_bytes: logo.length, content: logo, content_type: "image/png", object_key: null }] });
          });
        }
        if (/site_host_resolve/.test(sql)) {
          hostAsked++;
          return Promise.resolve({ rows: [{ r: { state: "found", row: "r1", kind: "sub", hostState: "active", slug: "senja", serves: true, broken: false, main: { kind: "sub", name: "senja" }, slot: 1 } }] });
        }
        return Promise.resolve({ rows: [] });
      },
    } as unknown as pg.Pool;
    const p1 = patientSite(db, "senja");
    await tick();
    const hostStartedDuringLogo = hostAsked;
    releaseLogo();
    expect((await p1)?.origin).toContain("senja.");
    expect(hostStartedDuringLogo).toBe(1);

    let releaseCatalog!: () => void;
    catalogRead.mockReturnValueOnce(new Promise((resolve) => {
      releaseCatalog = () => resolve({ state: "open", treatments: [{ slug: "facial" }] });
    }));
    const p2 = openBooking(db, "senja");
    await tick();
    const openStartedDuringCatalog = availability.mock.calls.length;
    releaseCatalog();
    expect(await p2).toContain("/booking");
    expect(openStartedDuringCatalog).toBe(1);
  });

  it("starts payments, onlineState and openBooking while patientSite is still pending on a verified patient page", async () => {
    let releaseSite!: () => void;
    siteRead.mockReturnValueOnce(new Promise((resolve) => { releaseSite = () => resolve(site); }));
    aftercareRead.mockResolvedValue({
      state: "verified", clinic_name: "Senja", branch_name: "Dago", accent: null, site_slug: "senja",
      masked_phone: "•••• 7890", contact: "+6281234567890", can_send: true, code_by: "staff",
      page: { name: "Rina", female: true, can_write: true, appointments: [], packages: [], plan: [], routine: [], products: [], again: [], aftercare: [], receipts: [], requests: [], answers: null },
    });
    const content = (AftercarePage({ params: Promise.resolve({ token: "A".repeat(43) }) }) as ReactElement<{ children: ReactElement<object> }>).props.children;
    const run = (content.type as (p: object) => Promise<ReactElement>)(content.props);
    await tick();
    const started = { pay: paymentsRead.mock.calls.length, online: onlineRead.mock.calls.length, catalog: catalogRead.mock.calls.length };
    releaseSite();
    await run;
    expect(started).toEqual({ pay: 1, online: 1, catalog: 1 });
  });
});

describe("proxy static caching on booking host and single site read on consented clinic routes", () => {
  it("does not stamp no-store/Vary: Cookie onto /_next/static/* on BOOKING_HOST while keeping writes refused and HTML no-store", async () => {
    vi.stubEnv("APP_HOST", "app.test");
    vi.stubEnv("BOOKING_HOST", "booking.test");
    vi.stubEnv("VENDOR_HOST", "vendor.test");
    vi.stubEnv("SITE_HOST", "site.test");
    const { proxy } = await import("../../src/proxy");
    try {
      const asset = await proxy(new NextRequest("http://booking.test/_next/static/chunks/app.js", { headers: { host: "booking.test" } }));
      expect(asset.status).toBe(200);
      expect(asset.headers.get("x-content-type-options")).toBe("nosniff");
      expect(asset.headers.get("cache-control")).toBeNull();
      expect(asset.headers.get("cdn-cache-control")).toBeNull();
      expect(asset.headers.get("vary")).toBeNull();
      expect(asset.headers.get("content-security-policy")).toBeNull();
      // Security boundaries stay intact: POST and next-action on static paths stay refused; HTML pages stay private, no-store.
      expect((await proxy(new NextRequest("http://booking.test/_next/static/chunks/app.js", { method: "POST", headers: { host: "booking.test" } }))).status).toBe(404);
      expect((await proxy(new NextRequest("http://booking.test/_next/static/chunks/app.js", { headers: { host: "booking.test", "next-action": "abc" } }))).status).toBe(404);
      const htmlRes = await proxy(new NextRequest(`http://booking.test/aftercare/${"A".repeat(43)}`, { headers: { host: "booking.test" } }));
      expect(htmlRes.headers.get("cache-control")).toBe("private, no-store");
      expect(htmlRes.headers.get("cdn-cache-control")).toBe("no-store");
      expect(htmlRes.headers.get("content-security-policy")).toContain("script-src 'self' 'nonce-");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads the published site once, not twice, on a consented clinic branch page", async () => {
    const secret = "s".repeat(32);
    vi.stubEnv("APP_HOST", "app.test");
    vi.stubEnv("BOOKING_HOST", "booking.test");
    vi.stubEnv("VENDOR_HOST", "vendor.test");
    vi.stubEnv("SITE_HOST", "site.test");
    vi.stubEnv("CLINIC_SITE_DOMAIN", "klinik.localhost");
    vi.stubEnv("APP_DATABASE_URL", "postgres://test@127.0.0.1/test");
    vi.stubEnv("PIXEL_CONSENT_SECRET", secret);
    const cookie = signPixelConsentCookie(secret, { slug: "senja", config: { metaPixelId: "1234567890", gaMeasurementId: null, revision: 1 }, choice: "terima" });
    const { proxy } = await import("../../src/proxy");
    try {
      const res = await proxy(new NextRequest("http://senja.klinik.localhost/cabang/dago", {
        headers: { host: "senja.klinik.localhost", cookie: `__Host-cd_pub_consent=${cookie}` },
      }));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toContain("https://www.facebook.com");
      expect(siteRead).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("KlinikMu hero image priority and page-speed seed fixtures", () => {
  it("sets fetchPriority=high on eager Shot and lazy-loads non-eager Shot without fetchPriority", () => {
    const pic = { src: "/_next/static/media/hero.webp", width: 800, height: 600 };
    const eager = renderToStaticMarkup(el(Shot, { pic, alt: "Hero", name: "Hero", eager: true }));
    expect(eager).toMatch(/<img [^>]*fetchPriority="high"/i);
    expect(eager).not.toContain('loading="lazy"');
    const lazy = renderToStaticMarkup(el(Shot, { pic, alt: "Below", name: "Below" }));
    expect(lazy).toContain('loading="lazy"');
    expect(lazy).not.toMatch(/fetchPriority="high"/i);
  });

  it("the synthetic WebP cover files used by page-speed.seed.ts pass checkPublicImage", () => {
    for (const file of ["src/app/klinikmu/gambar/situs-tenang.webp", "src/app/klinikmu/gambar/situs-tenang-ponsel.webp"]) {
      expect(checkPublicImage(readFileSync(file)).contentType).toBe("image/webp");
    }
  });
});
