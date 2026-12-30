// Markup of the public site and patient pages that needs no database (PR-64, PR-66, PR-70): what a visitor reads, rendered on the server.
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import PublicSiteNotFound from "../../src/app/(public)/[slug]/not-found";
import type { PublicSiteDto } from "../../src/modules/public-site";
import { siteLinks } from "../../src/modules/public-site/links";
import { normalizeLook } from "../../src/modules/public-site/look";
import { fixedSiteInfo, practiceAt } from "../../src/modules/public-site/pages";
import { SiteFrame } from "../../src/site-designs/_parts/frame";
import { legalBlocks, legalParts, LegalText } from "../../src/site-designs/_parts/legal";

vi.mock("server-only", () => ({}));
const calendar = vi.hoisted(() => ({ loaded: false }));
const buttonClient = vi.hoisted(() => ({ loaded: false }));
const photoEncoder = vi.hoisted(() => ({ loaded: false }));
vi.mock("../../src/components/ui/form-date", async (original) => {
  calendar.loaded = true;
  return original<typeof import("../../src/components/ui/form-date")>();
});
vi.mock("../../src/components/ui/button-element", async (original) => {
  buttonClient.loaded = true;
  return original<typeof import("../../src/components/ui/button-element")>();
});
vi.mock("../../src/app/(app)/pemeriksaan/_media/encode", async (original) => {
  photoEncoder.loaded = true;
  return original<typeof import("../../src/app/(app)/pemeriksaan/_media/encode")>();
});
let host = "book.test";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

const site = (body: string) =>
  ({
    brand: "Klinik Senja", slug: "klinik-senja", accent: null, logo: null, sections: { treatments: true, branches: true, doctors: false },
    builtAt: "2026-12-23T18:00:00Z", // 24 December in Jakarta
    branches: [{ slug: "bsd", name: "Cabang BSD", whatsapp: "+6281234567890" }], treatments: [],
    legalPages: { "kebijakan-pembatalan": { kind: "kebijakan-pembatalan", version: 1, templateSha256: "", body } },
  }) as unknown as PublicSiteDto;
const policy = (body: string) => renderToStaticMarkup(el(LegalText, { title: "Kebijakan Pembatalan", kind: "kebijakan-pembatalan", brand: "Klinik Senja", page: { body, version: 1 }, builtAt: "2026-12-23T18:00:00Z" }));
const RULE = "Hubungi kami di +6281234567890 paling lambat sehari sebelumnya.";

describe("published policy page", () => {
  it("leaves out only the standard title line of the stored text and links the phone number", () => {
    const html = policy(`Kebijakan Pembatalan dan Perubahan Jadwal Klinik Senja\n\n${RULE}`);
    expect(html).not.toContain("dan Perubahan Jadwal Klinik Senja");
    expect(html).toContain("Versi 1, berlaku sejak 24 Desember 2026");
    expect(html).toContain('href="tel:+6281234567890"');
    expect(html).toContain("+62 812-3456-7890</a> paling lambat sehari sebelumnya.");
  });
  it("a number the text calls WhatsApp opens the chat, not the dialler", () => {
    const html = policy("Hubungi kami lewat WhatsApp +6281234567890 secepatnya.");
    expect(html).toContain('href="https://wa.me/6281234567890"');
    expect(html).not.toContain("tel:");
  });
  it("keeps every other first line, and a longer digit run is no phone number", () => {
    const own = "Kebijakan Pembatalan ini berlaku untuk Klinik Senja\n\nIsi.";
    expect(policy(own)).toContain(own);
    expect(policy("Rekening +628123456789012345 bukan telepon.")).not.toContain("tel:");
  });
  it("shows numbered lines as headings and changes no character; a numbered sentence stays text", () => {
    const text = "Pembuka.\n\n1. Booking\nIsi booking.\n\n2. Harga\nLihat daftar:\n1. satu\n2. dua\n\n3. Kalimat biasa.\nLanjut.";
    const parts = legalParts(text);
    expect(parts.map((p) => p.line)).toEqual([null, "1. Booking", "2. Harga"]);
    expect(parts.map((p) => (p.line ?? "") + p.text).join("\n").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
  });
  it("draws lines with a dash as a list and keeps the lines around it", () => {
    const text = "Anda berhak:\n- melihat data;\n- hubungi +6281234567890.\nKami menjawab.";
    expect(legalBlocks(text).flatMap((b) => b.lines).join("\n")).toBe(text);
    const html = policy(text);
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).toContain("<li>melihat data;</li>");
    expect(html).toContain("Kami menjawab.</div>");
  });
});

describe("site frame", () => {
  const frame = (kind: "booking" | "legal") => renderToStaticMarkup(el(SiteFrame, {
    site: fixedSiteInfo({ dto: site(RULE), look: normalizeLook(null), licences: {}, doctors: [], links: siteLinks(), bookingOpen: true, now: new Date() }, kind), children: "isi" }));
  it("renders without loading the client button element or submit guard", () => {
    expect(frame("legal")).toContain("Klinik Senja");
    expect(buttonClient.loaded).toBe(false);
  });
  it("offers the menu except while booking; the clinic's name stays the way home and the policies stay", () => {
    expect(frame("legal")).toContain('aria-label="Navigasi situs klinik"');
    expect(frame("booking")).not.toContain('aria-label="Navigasi situs klinik"');
    expect(frame("booking")).toMatch(/<a href="\/"/);
    expect(frame("booking")).toContain('href="/kebijakan-privasi"');
  });
  it("names branches without a doubled word", () => {
    const two = { ...site(RULE), branches: [{ slug: "bsd", name: "Cabang BSD" }, { slug: "senopati", name: "Cabang Senopati" }] } as unknown as PublicSiteDto;
    expect(practiceAt(two, ["bsd"])).toBe("Praktik di Cabang BSD");
    expect(practiceAt(two, ["bsd", "senopati"])).toBe("Praktik di Cabang BSD dan Cabang Senopati");
  });
  it("never shows the code of a branch that opened after the last publish", () => {
    expect(practiceAt(site(RULE), ["bsd", "bandung"])).toBe("Praktik di Cabang BSD");
    expect(practiceAt(site(RULE), ["bandung"])).toBeNull();
  });
  it("the not-found page names no clinic and no address (Finding #8); on the app host staff get the way back", async () => {
    for (const [k, v] of [["APP_HOST", "app.test"], ["BOOKING_HOST", "book.test"], ["VENDOR_HOST", "vendor.test"], ["SITE_HOST", ""]]) vi.stubEnv(k, v);
    const html = renderToStaticMarkup(await PublicSiteNotFound());
    expect(html).toContain("Halaman tidak ditemukan");
    expect(html).not.toMatch(/href=|KlinikMu/);
    host = "app.test";
    expect(renderToStaticMarkup(await PublicSiteNotFound())).toContain('href="/"');
    vi.unstubAllEnvs();
  });
});

describe("aftercare instructions", () => {
  const list = async (n: number) => {
    const { Instructions } = await import("../../src/app/(public)/aftercare/[token]/forms");
    return renderToStaticMarkup(el(Instructions, { items: Array.from({ length: n }, (_, i) => ({ name: `Perawatan ${i + 1}`, aftercare: "Istirahat." })) }));
  };
  it("can load the guide, initial visit actions, and product reorder without loading the calendar or photo encoder", async () => {
    expect(await list(1)).toContain("Istirahat.");
    const { VisitActions } = await import("../../src/app/(public)/aftercare/[token]/visit-actions");
    const { ProductsAgain } = await import("../../src/app/(public)/aftercare/[token]/products-again");
    const visitHtml = renderToStaticMarkup(el(VisitActions, {
      token: "t", today: "2026-12-25", last: "2027-02-23",
      visit: { id: "v1", starts_at: "2026-12-28T03:00:00Z", timezone: "Asia/Jakarta", service: "Facial", branch: "BSD", address: null, map_url: null, state: "booked", hold_until: null, can: "self", limit_hours: 24, deposit: null, asked: null, before: { text: null, days: null } },
    }));
    const productsHtml = renderToStaticMarkup(el(ProductsAgain, {
      token: "t", today: "2026-12-25", last: "2027-01-24",
      branches: [{ id: "b1", name: "BSD", address: null, items: [{ item_id: "i1", name: "Serum", price: 150_000 }] }],
    }));
    expect(visitHtml).toContain("Ubah Jadwal");
    expect(productsHtml).toContain("Serum");
    expect(calendar.loaded).toBe(false);
    expect(photoEncoder.loaded).toBe(false);
  });
  it("shows the search only above five treatments and always every text", async () => {
    expect(await list(5)).not.toContain("Cari panduan");
    expect(await list(6)).toContain("Cari panduan");
    expect((await list(5)).match(/<li /g)).toHaveLength(5);
    expect((await list(6)).match(/<li /g)).toHaveLength(6);
  });
});
