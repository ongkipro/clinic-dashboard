// The outside of Halaman Pasien (BA-02, BA-04, BA-07, BA-08, BA-11): what stands around it, which way leads to the clinic, and that a link that is not
// opened yet, or no more, says nothing about the patient. No database: the reader of the link and the clinic's site are given.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const link = vi.hoisted(() => ({ now: {} as Record<string, unknown> }));
const at = vi.hoisted(() => ({ published: true, branches: true, whatsapp: ["+6281298765432", "+6281298765433"] as (string | null)[] }));
const runtime = vi.hoisted(() => ({
  session: undefined as string | undefined,
  online: null as Record<string, unknown> | null,
  onSite: undefined as (() => Promise<void>) | undefined,
  onCatalog: undefined as (() => Promise<void>) | undefined,
  onPayments: undefined as (() => Promise<void>) | undefined,
  onOnline: undefined as (() => Promise<void>) | undefined,
  buttonLoaded: false,
  photoEncoderLoaded: false,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (runtime.session ? { value: runtime.session } : undefined) }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), connection: async () => {} }));
vi.mock("../../src/components/ui/button-element", async (orig) => {
  runtime.buttonLoaded = true;
  return orig<typeof import("../../src/components/ui/button-element")>();
});
vi.mock("../../src/app/(app)/pemeriksaan/_media/encode", async (orig) => {
  runtime.photoEncoderLoaded = true;
  return orig<typeof import("../../src/app/(app)/pemeriksaan/_media/encode")>();
});
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => (await import("./clinic-host")).hostDb(["klinik-alpha"])) }));
vi.mock("../../src/modules/crm/aftercare/aftercare", async (orig) => ({ ...(await orig<object>()), aftercarePage: async () => link.now }));
vi.mock("../../src/modules/crm/patient-page/page", async (orig) => ({
  ...(await orig<object>()),
  payments: async () => { await runtime.onPayments?.(); return []; },
}));
vi.mock("../../src/modules/clinical/online/checks", async (orig) => ({
  ...(await orig<object>()),
  onlineState: async () => { await runtime.onOnline?.(); return runtime.online; },
}));
vi.mock("../../src/modules/public-site/booking/db", async (orig) => ({
  ...(await orig<object>()),
  getPublicBookingCatalog: async () => { await runtime.onCatalog?.(); return { state: "open", treatments: [{ slug: "facial" }] }; },
}));
vi.mock("../../src/modules/public-site/db", async (orig) => ({
  ...(await orig<object>()),
  resolvePublicSiteBySlug: async () => {
    await runtime.onSite?.();
    return at.published ? {
      state: "published", look: { mood: "tenang", accent: "#0A6E86" },
      dto: { oneLine: "Perawatan berbasis evaluasi dokter.", logo: null, sections: { branches: at.branches }, branches: at.whatsapp.map((whatsapp, i) => ({ name: ["Kemang", "Dago"][i], address: ["Jl. Kemang Raya 1", "Jl. Dago 2"][i], whatsapp })) },
    } : { state: "not_found" };
  },
}));
const { default: Page } = await import("../../src/app/(public)/aftercare/[token]/page");

const head = { clinic_name: "Klinik Alpha", branch_name: "Dago", accent: null, site_slug: "klinik-alpha", masked_phone: "•••• 7890", contact: "+6281298765433" as string | null, can_send: true, code_by: "whatsapp" };
const HOME = "http://klinik-alpha.klinik.localhost:3000";
const show = async (now: Record<string, unknown>) => {
  link.now = now;
  const content = (Page({ params: Promise.resolve({ token: "A".repeat(43) }) }) as ReactElement<{ children: ReactElement<object> }>).props.children;
  return renderToStaticMarkup(await (content.type as (p: object) => Promise<ReactElement>)(content.props));
};
const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
beforeEach(() => {
  Object.assign(at, { published: true, branches: true, whatsapp: ["+6281298765432", "+6281298765433"] });
  Object.assign(runtime, { session: undefined, online: null, onSite: undefined, onCatalog: undefined, onPayments: undefined, onOnline: undefined });
  vi.stubEnv("DEPLOY_ENV", "local");
});

describe("the frame of the clinic's site (BA-04)", () => {
  it("before the code it loads neither the client button guard nor the photo encoder", async () => {
    const html = await show({ ...head, state: "ready" });
    expect(html).toContain("Kirim Kode");
    expect(runtime.buttonLoaded).toBe(false);
    expect(runtime.photoEncoderLoaded).toBe(false);
  });
  it("name, line and policies of the clinic, all on its own address; no menu, booking or measuring", async () => {
    const html = await show({ ...head, state: "ready" });
    expect(html).toContain(`href="${HOME}/"`);
    for (const page of ["kebijakan-privasi", "syarat-ketentuan", "kebijakan-pembatalan"]) expect(html).toContain(`href="${HOME}/${page}"`);
    expect(html).not.toMatch(/Navigasi situs klinik|Buat Janji|\/booking|persetujuan-pixel|facebook|googletagmanager/);
    expect(html.match(/<main/g)).toHaveLength(1);
  });
  it("before the code it says clinic, branch and masked number, and no other branch", async () => {
    const t = text(await show({ ...head, state: "ready" }));
    expect(t).toContain("Dago");
    expect(t).toContain("•••• 7890");
    expect(t).not.toMatch(/Kemang|Halo,/);
  });
  it("without a published site the page stands alone as before", async () => {
    at.published = false;
    const html = await show({ ...head, site_slug: null, state: "ready" });
    expect(html).toMatch(/^<main[^>]*data-patient/);
    expect(html).not.toMatch(/<header class="@container|<footer/);
    expect(text(html)).toContain("Klinik Alpha");
  });
});

describe("the way to the clinic (BA-02)", () => {
  it("WhatsApp; else the telephone and the published address of the branch; never an address the clinic hides", async () => {
    const wa = await show({ ...head, state: "otp_locked" });
    expect(wa).toContain("https://wa.me/6281298765433");
    expect(wa).not.toContain("Jl. ");
    const phone = await show({ ...head, contact: "(022) 555-0101", state: "otp_locked" });
    expect(phone).toContain('href="tel:0225550101"');
    expect(text(phone)).toContain("Jl. Dago 2");
    expect(text(await show({ ...head, contact: null, state: "otp_locked" }))).toContain("Hubungi klinik: Jl. Dago 2");
    at.branches = false;
    expect(text(await show({ ...head, contact: null, state: "otp_locked" }))).toContain("Hubungi klinik langsung.");
  });
});

describe("a link that no longer opens (BA-08)", () => {
  it.each(["link_expired", "ended"])("%s: says what to do, the same for every patient and branch of the clinic", async (state) => {
    const one = await show({ ...head, state });
    const other = await show({ ...head, branch_name: "Kemang", masked_phone: "•••• 1111", contact: "+6281298765432", state });
    expect(one).toBe(other);
    expect(one).not.toMatch(/Dago|Kemang|7890|wa\.me/);
    expect(text(one)).toContain("membalas pesan yang berisi tautan ini");
    expect(one).toContain(`href="${HOME}/cabang"`);
  });
  it("a clinic with one published branch is one press away; a hidden branch list and a clinic without a site stay so", async () => {
    at.whatsapp = ["+6281298765432"];
    expect(await show({ ...head, state: "link_expired" })).toContain('href="https://wa.me/6281298765432"');
    at.whatsapp = ["021 555 0101"];
    expect(await show({ ...head, state: "link_expired" })).toContain('href="tel:0215550101"');
    at.branches = false;
    expect(await show({ ...head, state: "link_expired" })).toMatch(new RegExp(`href="${HOME}/"[^>]*>Buka Situs Klinik`));
    at.published = false;
    expect(await show({ ...head, state: "link_expired" })).not.toContain("<a ");
  });
  it("an unknown link still names no clinic and offers nothing", async () => {
    const html = await show({ state: "not_found" });
    expect(html).not.toMatch(/<a |Klinik Alpha/);
    expect(text(html)).toBe("Halaman Pasien Tautan ini tidak dikenali. Buka kembali tautan dari klinik, atau minta tautan baru.");
  });
});

describe("the open page", () => {
  const page = { name: "Rina", female: true, can_write: true, appointments: [], packages: [], plan: [], routine: [], products: [], again: [], aftercare: [], receipts: [], requests: [], answers: null };
  const order = (html: string) => [...html.matchAll(/<h2 id="h-(\w+)"/g)].map((m) => m[1]);
  it("the instructions stand before the empty message (BA-07)", async () => {
    const html = await show({ ...head, state: "verified", page: { ...page, aftercare: [{ name: "Facial", aftercare: "Istirahat.", on: "2026-12-28" }], packages: [{ name: "Paket", left: 2, until: null }] } });
    expect(order(html)).toEqual(["janji", "panduan", "sesi", "pesan"]);
    expect(html).toContain("min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]");
  });
  it("with nothing to show yet it is one column (BA-11), and offers Buat Janji only while a code can be sent (B1)", async () => {
    const html = await show({ ...head, state: "verified", page });
    expect(order(html)).toEqual(["janji", "pesan"]);
    expect(html).not.toContain("min-[1000px]:grid-cols");
    expect(html).toContain(`href="${HOME}/booking"`);
    vi.stubEnv("DEPLOY_ENV", "production");
    const closed = await show({ ...head, state: "verified", page });
    expect(closed).not.toContain("/booking");
    expect(text(closed)).toContain("Tulis ke klinik untuk membuat jadwal.");
  });
  it("each upcoming appointment offers Simpan ke Kalender pointing to its checked .ics route; unverified never does (10)", async () => {
    const apptId = "0193a000-0000-7000-8000-000000000099";
    const tok = "A".repeat(43);
    const open = await show({
      ...head,
      state: "verified",
      page: {
        ...page,
        appointments: [{
          id: apptId,
          starts_at: "2027-01-05T03:00:00Z",
          timezone: "Asia/Jakarta",
          service: "Facial Rahasia",
          branch: "Dago",
          address: "Jl. Dago 2",
          map_url: "https://maps.example.test/dago",
          state: "booked",
          hold_until: null,
          can: "self",
          limit_hours: 24,
          deposit: null,
          asked: null,
          before: { text: null, days: null },
        }],
      },
    });
    expect(open).toContain(`href="/aftercare/${tok}/kalender/${apptId}"`);
    expect(open).toContain("Simpan ke Kalender");
    expect(await show({ ...head, state: "ready" })).not.toContain("Simpan ke Kalender");
  });
  it("reads site, booking status, payments, and online checks concurrently on an open patient page", async () => {
    runtime.session = "sess-parallel";
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const mark = (name: string) => () => { started.push(name); return gate; };
    runtime.onSite = mark("site");
    runtime.onCatalog = mark("catalog");
    runtime.onPayments = mark("payments");
    runtime.onOnline = mark("online");

    const pending = show({ ...head, state: "verified", page });
    await new Promise((r) => setTimeout(r, 20));
    const concurrent = [...started];
    release();
    await pending;

    expect(concurrent).toEqual(expect.arrayContaining(["site", "catalog", "payments", "online"]));
  });
  it("draws the urgent phone banner and closed online-check disclosure without loading the photo encoder", async () => {
    runtime.online = {
      why: null, hours: 24,
      sent: [{ id: "c1", complaint: "Bengkak", at: "2026-12-28T03:00:00Z", timezone: "Asia/Jakarta", photos: 1, red: true, called: false, answers: [] }],
    };
    const html = await show({ ...head, state: "verified", page });
    await new Promise((r) => setTimeout(r, 50));
    expect(html).toContain("Telepon Klinik");
    expect(html).toContain("Kirim Cek Baru");
    expect(runtime.photoEncoderLoaded).toBe(false);
  });
});
