// One shared .ics calendar file for booking confirmation and Halaman Pasien (10, PRIV-15).
// Tests RFC 5545 escaping, CRLF injection hardening, UTF-8 75-octet folding, absence of treatment names,
// and host/tenant/token/cookie checks on both route handlers.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { appointmentIcs, escapeIcsText, foldIcsLine } from "../../src/lib/ics";

const h = vi.hoisted(() => ({
  catalog: {} as Record<string, unknown>,
  site: {} as Record<string, unknown>,
  patient: {} as Record<string, unknown>,
}));

vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/public-site", () => ({
  resolvePublicSiteBySlug: async () => h.site,
}));
vi.mock("../../src/modules/public-site/booking/db", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/public-site/booking/db")>()),
  getPublicBookingCatalog: async () => h.catalog,
}));
vi.mock("../../src/modules/crm/aftercare/aftercare", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/crm/aftercare/aftercare")>()),
  aftercarePage: async () => h.patient,
}));

const { handleBookingCalendarGet } = await import("../../src/app/api/v1/public/booking/kalender/handler");
const { handlePatientCalendarGet } = await import("../../src/app/(public)/aftercare/[token]/kalender/[id]/handler");
const { BOOKING_COOKIES, publicBookingIntentRef, signBookingCookiePayload } = await import("../../src/modules/public-site/booking/db");
const { sessionCookie } = await import("../../src/modules/crm/aftercare/aftercare");
const { hostDb } = await import("./clinic-host");

const ENV = { DEPLOY_ENV: "local", BOOKING_HOST: "booking.localhost:3000" };
const PROD_ENV = { DEPLOY_ENV: "production", BOOKING_HOST: "booking.klinik.example", PUBLIC_BOOKING_HMAC_SECRET: "s".repeat(32) };
const REF = publicBookingIntentRef("calendar-intent-token");
const TOK = "B".repeat(43);
const APPT_ID = "0193a000-0000-7000-8000-000000000042";

const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, "");

beforeEach(() => {
  h.catalog = {
    state: "open",
    slug: "klinik-alpha",
    brand: "Klinik Alpha, Estetika; Utama",
    treatments: [{ slug: "botox-rahasia", name: "Botox Rahasia Medis", durationMin: 45, dpRequired: false, dpAmount: null, branchSlugs: ["dago"] }],
    branches: [{ slug: "dago", name: "Cabang Dago", timezone: "Asia/Jakarta", whatsapp: null, dpBooking: false, dpCutoffHours: 24 }],
    doctors: [],
  };
  h.site = {
    state: "published",
    dto: {
      branches: [{ slug: "dago", name: "Cabang Dago", address: "Jl. Dago No. 12, Bandung\nLantai 2" }],
    },
  };
  h.patient = {
    state: "verified",
    clinic_name: "Klinik Alpha",
    branch_name: "Cabang Dago",
    accent: null,
    site_slug: "klinik-alpha",
    masked_phone: "•••• 7890",
    contact: null,
    can_send: true,
    code_by: "whatsapp",
    page: {
      name: "Rina",
      female: true,
      can_write: true,
      appointments: [{
        id: APPT_ID,
        starts_at: "2027-01-05T03:00:00Z",
        timezone: "Asia/Jakarta",
        service: "Botox Rahasia Medis",
        branch: "Cabang Dago",
        address: "Jl. Dago No. 12, Bandung",
        map_url: null,
        state: "booked",
        hold_until: null,
        can: "self",
        limit_hours: 24,
        deposit: null,
        asked: null,
        before: { text: null, days: null },
      }],
      packages: [],
      plan: [],
      routine: [],
      products: [],
      again: [],
      aftercare: [],
      receipts: [],
      requests: [],
      answers: null,
    },
  };
});

describe("shared .ics builder (src/lib/ics.ts)", () => {
  it("escapes backslashes, semicolons, commas, and neutralises CRLF/property injection", () => {
    const escaped = escapeIcsText("Klinik A\\B; C, D\r\nATTACH:https://evil.test\x00");
    expect(escaped).toBe("Klinik A\\\\B\\; C\\, D\\nATTACH:https://evil.test");
    expect(escaped).not.toMatch(/[\r\n\x00]/);
  });

  it("folds lines at 75 UTF-8 octets without breaking multi-byte characters", () => {
    const line = `LOCATION:${"Jalan Estetika É ".repeat(8)}`;
    const folded = foldIcsLine(line);
    for (const part of folded.split("\r\n")) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
    }
    expect(unfold(folded)).toBe(line);
  });

  it("builds a valid RFC 5545 VCALENDAR with CRLF, clinic, branch, address, UTC start/end and rejects invalid ranges", () => {
    const raw = appointmentIcs({
      uid: "booking-1234abcd@klinikmu.id",
      clinic: "Klinik Alpha, Pusat",
      branch: "Dago; Utara",
      address: "Jl. Dago 12\r\nSTATUS:CANCELLED",
      startsAt: "2027-01-05T03:00:00Z",
      endsAt: "2027-01-05T03:45:00Z",
      now: new Date("2027-01-01T00:00:00Z"),
    });
    expect(raw).not.toBeNull();
    expect(raw!.endsWith("\r\n")).toBe(true);
    expect(raw!.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const flat = unfold(raw!);
    expect(flat).toContain("BEGIN:VCALENDAR\r\n");
    expect(flat).toContain("DTSTART:20270105T030000Z\r\n");
    expect(flat).toContain("DTEND:20270105T034500Z\r\n");
    expect(flat).toContain("SUMMARY:Janji di Klinik Alpha\\, Pusat\r\n");
    expect(flat).toContain("LOCATION:Dago\\; Utara\\, Jl. Dago 12\\nSTATUS:CANCELLED\r\n");
    // Injected STATUS property must stay inside escaped text, never as its own line
    expect(flat).not.toContain("\r\nSTATUS:CANCELLED\r\n");
    expect(appointmentIcs({ uid: "x", clinic: "A", branch: null, address: null, startsAt: "2027-01-05T04:00:00Z", endsAt: "2027-01-05T03:00:00Z" })).toBeNull();
  });
});

describe("booking confirmation .ics route (/api/v1/public/booking/kalender)", () => {
  const cookieFor = (overrides: Record<string, string | number> = {}, env = ENV) =>
    `${BOOKING_COOKIES.confirm}=${signBookingCookiePayload({
      slug: "klinik-alpha",
      intent: REF,
      code: "ABCDEF12",
      status: "confirmed",
      layanan: "botox-rahasia",
      cabang: "dago",
      mulai: "2027-01-05T03:00:00Z",
      akhir: "2027-01-05T03:45:00Z",
      exp: Math.floor(Date.now() / 1000) + 300,
      ...overrides,
    }, env)}`;

  const call = (opts: { host?: string; intent?: string; cookie?: string; fetchSite?: string } = {}) => {
    const host = opts.host ?? "klinik-alpha.klinik.localhost:3000";
    const intent = opts.intent ?? REF;
    const headers: Record<string, string> = { host };
    if (opts.cookie !== undefined) headers.cookie = opts.cookie;
    if (opts.fetchSite) headers["sec-fetch-site"] = opts.fetchSite;
    const req = new NextRequest(`http://${host}/api/v1/public/booking/kalender?intent=${encodeURIComponent(intent)}`, { headers });
    return handleBookingCalendarGet(req, hostDb(["klinik-alpha", "klinik-beta"]) as never, { env: ENV });
  };

  it("returns escaped .ics with clinic, branch, address and exact time, and never the treatment name", async () => {
    const res = await call({ cookie: cookieFor() });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("content-disposition")).toContain("janji-kunjungan.ics");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = unfold(await res.text());
    expect(body).toContain("SUMMARY:Janji di Klinik Alpha\\, Estetika\\; Utama\r\n");
    expect(body).toContain("LOCATION:Cabang Dago\\, Jl. Dago No. 12\\, Bandung\\nLantai 2\r\n");
    expect(body).toContain("DTSTART:20270105T030000Z\r\n");
    expect(body).toContain("DTEND:20270105T034500Z\r\n");
    expect(body).not.toContain("Botox");
    expect(body).not.toContain("Rahasia");
  });

  it("an unpaid hold is a tentative entry that says so; a settled booking is not", async () => {
    const held = unfold(await (await call({ cookie: cookieFor({ status: "held" }) })).text());
    for (const x of ["STATUS:TENTATIVE\r\n", "(menunggu DP)\r\n", "Tanpa DP\\, janji ini dilepas."]) expect(held).toContain(x);
    const settled = unfold(await (await call({ cookie: cookieFor() })).text());
    expect(settled).toContain("STATUS:CONFIRMED\r\n");
    expect(settled).not.toContain("DP");
  });

  it("refuses another tenant's host, forged/missing cookie, mismatched intent, cross-site fetch, or closed clinic", async () => {
    expect((await call({ host: "klinik-beta.klinik.localhost:3000", cookie: cookieFor() })).status).toBe(404);
    expect((await call({ host: "unknown.klinik.localhost:3000", cookie: cookieFor() })).status).toBe(404);
    expect((await call({ cookie: "" })).status).toBe(404);
    expect((await call({ cookie: `${BOOKING_COOKIES.confirm}=forged` })).status).toBe(404);
    expect((await call({ cookie: cookieFor(), intent: "0".repeat(32) })).status).toBe(404);
    expect((await call({ cookie: cookieFor(), fetchSite: "cross-site" })).status).toBe(403);
    h.catalog = { state: "not_found" };
    expect((await call({ cookie: cookieFor() })).status).toBe(404);
  });
});

describe("patient page .ics route (/aftercare/[token]/kalender/[id])", () => {
  const call = (opts: { host?: string; token?: string; id?: string; cookie?: string; fetchSite?: string; env?: Record<string, string | undefined> } = {}) => {
    const host = opts.host ?? "booking.localhost:3000";
    const token = opts.token ?? TOK;
    const id = opts.id ?? APPT_ID;
    const headers: Record<string, string> = { host };
    if (opts.cookie !== undefined) headers.cookie = opts.cookie;
    else headers.cookie = `${sessionCookie(token)}=session-secret-token`;
    if (opts.fetchSite) headers["sec-fetch-site"] = opts.fetchSite;
    const req = new NextRequest(`http://${host}/aftercare/${token}/kalender/${id}`, { headers });
    return handlePatientCalendarGet(req, {} as never, { token, id }, { env: opts.env ?? ENV });
  };

  it("returns .ics with clinic, branch, address and time for a verified appointment, without the treatment name", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    const body = unfold(await res.text());
    expect(body).toContain("SUMMARY:Janji di Klinik Alpha\r\n");
    expect(body).toContain("LOCATION:Cabang Dago\\, Jl. Dago No. 12\\, Bandung\r\n");
    expect(body).toContain("DTSTART:20270105T030000Z\r\n");
    expect(body).toContain("DTEND:20270105T040000Z\r\n");
    expect(body).not.toContain("Botox");
    expect(body).not.toContain(APPT_ID);
  });

  it("an unpaid hold is a tentative entry here too", async () => {
    const page = h.patient.page as { appointments: Record<string, unknown>[] };
    page.appointments[0].state = "held";
    expect(unfold(await (await call()).text())).toContain("STATUS:TENTATIVE\r\n");
  });

  it("refuses wrong host, cross-site fetch, missing session cookie, unverified/expired page, malformed token/id, or unknown appointment", async () => {
    expect((await call({ host: "evil.test", env: PROD_ENV })).status).toBe(403);
    expect((await call({ host: "booking.klinik.example", env: { DEPLOY_ENV: "production" } })).status).toBe(403);
    expect((await call({ fetchSite: "cross-site" })).status).toBe(403);
    expect((await call({ cookie: "" })).status).toBe(404);
    expect((await call({ token: "short" })).status).toBe(404);
    expect((await call({ id: "not-a-uuid" })).status).toBe(404);
    expect((await call({ id: "0193a000-0000-7000-8000-000000000099" })).status).toBe(404);
    for (const state of ["not_found", "ready", "otp_sent", "otp_locked", "ended", "link_expired"]) {
      h.patient = { ...h.patient, state, page: undefined };
      expect((await call()).status, state).toBe(404);
    }
  });
});
