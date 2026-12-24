// Markup of the public site and patient pages that needs no database (PR-64, PR-66, PR-70): what a visitor reads, rendered on the server.
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Instructions } from "../../src/app/(public)/aftercare/[token]/forms";
import { LegalPage, practiceAt, PublicShell } from "../../src/app/(public)/[slug]/_shared";
import PublicSiteNotFound from "../../src/app/(public)/[slug]/not-found";
import type { PublicSiteDto } from "../../src/modules/public-site";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

const site = (body: string) =>
  ({
    brand: "Klinik Senja", slug: "klinik-senja", accent: null, logo: null, sections: { treatments: true, branches: true, doctors: false },
    builtAt: "2026-12-23T18:00:00Z", // 24 December in Jakarta
    branches: [{ slug: "bsd", name: "Cabang BSD", whatsapp: "+6281234567890" }], treatments: [],
    legalPages: { "kebijakan-pembatalan": { kind: "kebijakan-pembatalan", version: 1, templateSha256: "", body } },
  }) as unknown as PublicSiteDto;
const policy = (body: string) => renderToStaticMarkup(el(LegalPage, { site: site(body), kind: "kebijakan-pembatalan", title: "Kebijakan Pembatalan" }));
const RULE = "Hubungi kami di +6281234567890 paling lambat sehari sebelumnya.";

describe("published policy page", () => {
  it("leaves out only the standard title line of the stored text and links the phone number", () => {
    const html = policy(`Kebijakan Pembatalan dan Perubahan Jadwal Klinik Senja\n\n${RULE}`);
    expect(html).not.toContain("dan Perubahan Jadwal Klinik Senja");
    expect(html).toContain("Versi 1, berlaku sejak 24 Desember 2026");
    expect(html).toContain('href="tel:+6281234567890"');
    expect(html).toContain("+62 812-3456-7890</a> paling lambat sehari sebelumnya.");
  });
  it("keeps every other first line, and a longer digit run is no phone number", () => {
    const own = "Kebijakan Pembatalan ini berlaku untuk Klinik Senja\n\nIsi.";
    expect(policy(own)).toContain(own);
    expect(policy("Rekening +628123456789012345 bukan telepon.")).not.toContain("tel:");
  });
});

describe("site frame", () => {
  const frame = (hideMenu?: boolean) => renderToStaticMarkup(el(PublicShell, { site: site(RULE), active: "home", cta: { page: "beranda" }, hideMenu, children: "isi" }));
  it("offers the menu unless the page hides it; the clinic's name stays the way home", () => {
    expect(frame()).toContain('aria-label="Navigasi situs klinik"');
    expect(frame(true)).not.toContain('aria-label="Navigasi situs klinik"');
    expect(frame(true)).toMatch(/<a href="\/klinik-senja"/);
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
  it("the not-found page names no clinic and no address (Finding #8)", () => {
    const html = renderToStaticMarkup(el(PublicSiteNotFound));
    expect(html).toContain("Halaman Tidak Ditemukan");
    expect(html).not.toMatch(/href=/);
  });
});

describe("aftercare instructions", () => {
  const list = (n: number) => renderToStaticMarkup(el(Instructions, { items: Array.from({ length: n }, (_, i) => ({ name: `Perawatan ${i + 1}`, aftercare: "Istirahat." })) }));
  it("shows the search only above five treatments and always every text", () => {
    expect(list(5)).not.toContain("Cari panduan");
    expect(list(6)).toContain("Cari panduan");
    expect(list(5).match(/<li /g)).toHaveLength(5);
    expect(list(6).match(/<li /g)).toHaveLength(6);
  });
});
