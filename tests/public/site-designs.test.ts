// Every custom design of the public clinic site must pass here (docs/site-designs.md): it draws each page with little and with much data, leaves out nothing
// patients must see, writes no address itself, and its source holds nothing a design may not do. Beside it: the way back to the default, and the preview link.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement as el, Fragment, memo, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PublicSiteDto } from "../../src/modules/public-site";
import { previewToken, previewUrl, readPreviewToken } from "../../src/modules/public-site/design-preview";
import { siteLinks } from "../../src/modules/public-site/links";
import { normalizeLook } from "../../src/modules/public-site/look";
import { buildPage, type PageAsk, type SiteInput } from "../../src/modules/public-site/pages";
import { CONTRACT, type HomePage, type PageModel, type TreatmentPage } from "../../src/site-designs/_contract";
import { CUSTOM_DESIGNS, type CustomDesign } from "../../src/site-designs/_registry";
import { drawPage, leftOut, renderSitePage, workOut } from "../../src/site-designs/_render";
import { defaultDesign } from "../../src/site-designs/default";

const DIR = join(import.meta.dirname, "../../src/site-designs");
const HASH = "a".repeat(64);

// ── Two made-up clinics: one with almost nothing, one with everything. ──────────────────────────────────────────────────────────────
const NAMES = ["Cabang BSD", "Cabang Senopati", "Cabang Bandung Dago Atas", "Cabang Surabaya Timur", "Cabang Bali Sanur"];
function input(rich: boolean): SiteInput {
  const branches = NAMES.slice(0, rich ? 5 : 1).map((name, i) => ({
    slug: `cabang-${i + 1}`, name, city: rich ? `Kota ${i + 1}` : null, address: rich ? `Jalan Contoh Nomor ${i + 1}, Kota ${i + 1}` : null, timezone: "Asia/Jakarta",
    mapUrl: rich ? "https://maps.app.goo.gl/contoh" : null, whatsapp: rich ? "6281234567890" : null,
    hours: rich ? [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "09:00", closes: "18:00" })) : [],
    closures: rich ? [{ date: "2026-12-31", opens: null, closes: null }, { date: "2027-01-02", opens: "12:00", closes: "14:00" }] : [],
  }));
  const tariff = (n: number) => (rich ? { kind: "amount", text: `Mulai Rp${n}50.000`, note: "Termasuk konsultasi dokter." } : { kind: "consultation", text: "Harga dijelaskan saat konsultasi.", note: null });
  const treatments = Array.from({ length: rich ? 12 : 1 }, (_, i) => ({
    slug: `perawatan-${i + 1}`, name: rich && i === 1 ? "Perawatan Wajah dengan Nama yang Panjang Sekali untuk Kulit Kering" : `Perawatan ${i + 1}`, purpose: `Membersihkan kulit wajah, langkah ${i + 1}.`,
    category: rich ? ["facial", "laser", "peeling"][i % 3] : null, duration: rich ? "Sekitar 45 menit" : null, performedBy: rich ? "Dokter" : null, downtime: rich ? "Satu hari" : null, sessions: null,
    contraindications: `Tidak untuk kulit yang sedang luka, nomor ${i + 1}.`, heroPhoto: rich && i % 2 === 0 ? `/media/public/klinik/${HASH}.webp` : null, heroAlt: "Ruang perawatan", caption: null,
    bookable: rich ? i !== 3 : false, branchSlugs: branches.map((b) => b.slug), tariff: tariff(i + 1), branchTariffs: branches.map((b, k) => ({ branchSlug: b.slug, tariff: tariff(i + k + 1) })),
  }));
  const legal = (kind: string) => ({ kind, version: 1, templateSha256: "", body: "Isi." });
  const dto = {
    brand: rich ? "Klinik Estetika Sudirman Bandung" : "Klinik Senja", slug: "klinik", accent: null, heroPhoto: rich ? `/media/public/klinik/${HASH}.jpg` : null, logo: rich ? `/media/public/klinik/${HASH}.png` : null,
    oneLine: rich ? "Perawatan kulit dengan pemeriksaan dokter lebih dulu." : null, sections: { treatments: true, branches: true, doctors: rich }, branches, treatments, doctors: [],
    legalPages: { "kebijakan-privasi": legal("kebijakan-privasi"), "syarat-ketentuan": legal("syarat-ketentuan"), "kebijakan-pembatalan": legal("kebijakan-pembatalan") }, builtAt: "2026-12-24T03:00:00Z",
  } as unknown as PublicSiteDto;
  const doctors = (rich ? ["dr. Maya Paramitha, Sp.D.V.E.", "dr. Raka Wijaya", "dr. Sinta", "dr. Bima Prakoso", "dr. Laras"] : []).map((name, i) => ({
    slug: `dokter-${i + 1}`, name, title: i === 0 ? "Dokter Spesialis Dermatologi" : null, photoUrl: i % 2 ? `/api/v1/public/doctor-photo/klinik/dokter-${i + 1}?v=${"b".repeat(24)}` : null,
    branchSlugs: [branches[i % 5].slug], focusAreas: i === 0 ? ["Jerawat"] : [], scheduleSummary: i === 0 ? "Senin sampai Rabu" : null, sipNumbers: [{ branchName: branches[i % 5].name, sip: `SIP ${i + 1}` }],
  })) as unknown as SiteInput["doctors"];
  return { dto, look: normalizeLook({}), licences: rich ? { "cabang-1": "Izin 123/2026" } : {}, doctors, links: siteLinks(), bookingOpen: true, now: new Date("2026-12-25T03:00:00Z") };
}
const ASKS: PageAsk[] = [{ page: "home" }, { page: "treatments" }, { page: "treatment", slug: "perawatan-1" }, { page: "treatment", slug: "perawatan-2" }, { page: "treatment", slug: "perawatan-4" }, { page: "doctors" },
  { page: "doctor", slug: "dokter-1" }, { page: "doctor", slug: "dokter-2" }, { page: "branches" }, { page: "branch", slug: "cabang-1" }];
const models = [false, true].flatMap((rich) => ASKS.map((ask) => ({ rich, model: buildPage(input(rich), ask) }))).filter((m): m is { rich: boolean; model: PageModel } => m.model !== null);
const home = models.find((m) => m.rich && m.model.page === "home")!.model as HomePage;
const treatment = models.find((m) => m.rich && m.model.page === "treatment")!.model as TreatmentPage;

function hrefsOf(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === "string") found.add(value);
  else if (value && typeof value === "object") Object.values(value).forEach((v) => hrefsOf(v, found));
  return found;
}
const unescape = (s: string) => s.replaceAll("&amp;", "&");

describe.each([{ key: "default", contract: CONTRACT, label: "Tampilan standar", pages: defaultDesign } as CustomDesign, ...CUSTOM_DESIGNS])("design $key", (design) => {
  it.each(models.map((m) => [`${m.model.page}${m.rich ? " with much data" : " with little data"}`, m.model] as const))("draws %s", (_name, model) => {
    const drawn = drawPage(model, { key: design.key, contract: CONTRACT }, design);
    expect(drawn.reason).toBeNull();
    expect(drawn.custom).toBe(Boolean(design.pages[model.page]));
    const html = renderToStaticMarkup(el(Fragment, null, drawn.node));
    expect(html).not.toMatch(/<(?:script|style|form|iframe|input|object|embed)\b|undefined|\[object|NaN/);
    const known = hrefsOf(model);
    for (const [, name, url] of html.matchAll(/ (href|src)="([^"]*)"/g)) expect(url.startsWith("#") || known.has(unescape(url)), `${name} ${url}`).toBe(true);
    for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) expect(tag).toContain(" alt=");
    for (const [tag] of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) expect(tag).toContain("noopener");
  });
});

describe("the list of designs", () => {
  const folders = readdirSync(DIR).filter((f) => statSync(join(DIR, f)).isDirectory() && f !== "_parts" && f !== "default");
  it("has one row per folder, with a key of its own", () => {
    expect(CUSTOM_DESIGNS.map((d) => d.key).sort()).toEqual(folders.sort());
    for (const d of CUSTOM_DESIGNS) {
      expect(d.key).toMatch(/^[a-z][a-z0-9-]{2,39}$/);
      expect(d.label.length).toBeGreaterThan(2);
      expect(d.contract, `${d.key} was written for another contract`).toBe(CONTRACT);
      expect(Object.keys(d.pages).length).toBeGreaterThan(0);
    }
  });
  // 6.2: a design is a picture of the model, nothing else.
  it.each(folders)("%s holds only what a design may do", (folder) => {
    const files = readdirSync(join(DIR, folder), { recursive: true }).map(String).filter((f) => statSync(join(DIR, folder, f)).isFile());
    for (const f of files) {
      expect(f).toMatch(/^[a-z0-9-]+(?:\.module\.css|\.tsx?|\.svg|\.webp|\.jpg)$|^LICENCE\.md$/);
      const source = /\.(?:tsx?|css)$/.test(f) ? readFileSync(join(DIR, folder, f), "utf8") : "";
      const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
      for (const [, from] of code.matchAll(/(?:from|import)\s*\(?["']([^"']+)["']/g)) expect(from, `${folder}/${f}`).toMatch(/^(?:react|\.\.\/_contract|\.\.\/_registry|\.\.\/_parts\/[a-z]+|\.\/[a-z0-9-]+(?:\.module\.css|\.svg|\.webp|\.jpg)?)$/);
      expect(code, `${folder}/${f}`).not.toMatch(/["']use (?:client|server)["']|\basync\b|\bawait\b|dangerouslySetInnerHTML|<(?:script|style|form|iframe|input|object|embed)\b|\buse[A-Z]\w*\(|\brequire\(|\bfetch\(|\bprocess\.|\beval\(|\bstyle=/);
      expect(code, `${folder}/${f}`).not.toMatch(/https?:\/\/(?!www\.w3\.org\/)|@import|@font-face|url\(|(?:href|src)=(?:"(?!#)|\{[`"'](?!#))/);
      expect(source, `${folder}/${f}: store words, em-dash`).not.toMatch(/Keranjang|Checkout|Pesanan|Pembeli|Pengiriman|—/);
    }
  });
});

describe("the way back to the default (6.3)", () => {
  const choice = { key: "uji", contract: CONTRACT };
  const design = (draw: (m: HomePage) => ReactNode, more: Partial<CustomDesign> = {}): CustomDesign => ({ key: "uji", label: "Uji", contract: CONTRACT, pages: { home: draw }, ...more });
  const Broken = () => { throw new TypeError("rahasia pasien"); };
  const standard = renderToStaticMarkup(el(Fragment, null, renderSitePage(home)));
  const page = (d: CustomDesign | undefined) => {
    const drawn = drawPage(home, choice, d);
    return { reason: drawn.reason, same: renderToStaticMarkup(el(Fragment, null, drawn.node)) === standard, custom: drawn.custom };
  };
  it.each([
    ["throws at the top", design(() => { throw new RangeError("x"); }), "RangeError"],
    ["throws in a part deep below", design((m) => el("main", null, el("div", null, [el(Broken, { key: "a" })]), m.site.brand)), "TypeError"],
    ["is async", design((async () => null) as never), "async"],
    ["has an async part", design(() => el("main", null, el((async () => null) as never))), "async"],
    ["uses a hook", design(() => el(() => { throw new Error("Invalid hook call"); })), "Error"],
    ["returns an object", design((() => ({ a: 1 })) as never), "not_drawable"],
    ["hides a part in memo", design((m) => el("main", null, el("h1", null, m.site.brand), el(memo(Broken)))), "not_drawable"],
    ["hands a broken part over in a list", design((m) => el("main", null, el("h1", null, m.site.brand), el("div", { "data-x": [el(Broken, { key: "a" })] } as never))), "TypeError"],
    ["leaves out the legal links", design((m) => el("main", null, el("h1", null, m.site.brand))), "left_out_legal"],
    ["is not in the code", undefined, "unknown_design"],
    ["was written for another contract", design(() => null, { contract: CONTRACT + 1 }), "other_contract"],
  ] as const)("a design that %s", (_name, d, reason) => {
    expect(page(d as CustomDesign | undefined)).toEqual({ reason, same: true, custom: false });
  });
  it("logs the design, the page and the reason, never the content", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    renderSitePage(home, { key: "tidak-ada", contract: 1 });
    expect(log.mock.calls).toEqual([["site-designs: the default is drawn", { design: "tidak-ada", page: "home", reason: "unknown_design" }]]);
    log.mockRestore();
  });
  it("a page the design does not have is the default's, inside the design's theme", () => {
    const drawn = drawPage(treatment, choice, design(() => null, { theme: "tema-uji" }));
    expect(drawn).toMatchObject({ custom: false, reason: null });
    expect(renderToStaticMarkup(el(Fragment, null, drawn.node))).toContain('<div class="tema-uji');
  });
  it("notices a hidden or shortened warning, result and price", () => {
    const { site } = treatment;
    const frame = (...children: ReactNode[]) => el("main", null, el("h1", null, site.brand), site.legal.map((l) => el("a", { key: l.href, href: l.href })), el("a", { href: site.book! }), el("a", { href: treatment.book! }), ...children);
    const p = (text: string | null, props = {}) => el("p", { key: text, ...props }, text);
    const all = [p(treatment.treatment.price), p(treatment.caution), p(treatment.result)];
    expect(leftOut(treatment, frame(...all))).toBeNull();
    expect(leftOut(treatment, frame(all[0], p(treatment.caution!.slice(0, 20)), all[2]))).toBe("caution");
    expect(leftOut(treatment, frame(all[0], p(treatment.caution, { hidden: true }), all[2]))).toBe("caution");
    expect(leftOut(treatment, frame(all[0], all[1]))).toBe("result");
    expect(leftOut(treatment, frame(all[1], all[2]))).toBe("price");
  });
  it("keeps keys, fragments and HTML as they were", () => {
    const Row = ({ n }: { n: number }) => el(Fragment, null, el("b", null, n), " ", el("i", null, "x"));
    const tree = el("ul", { className: "k" }, [1, 2].map((n) => el(Row, { key: n, n })), null, false, "teks");
    expect(renderToStaticMarkup(el(Fragment, null, workOut(tree)))).toBe(renderToStaticMarkup(tree));
  });
});

describe("the preview link (6.4)", () => {
  const p = { slug: "klinik-senja", key: "contoh-studio", contract: 1 };
  const at = Date.parse("2026-12-25T03:00:00Z");
  const env = { BETTER_AUTH_SECRET: "x".repeat(32) };
  it("opens for 30 minutes and only unchanged", () => {
    const token = previewToken(p, at, env);
    expect(readPreviewToken(token, at + 29 * 60_000, env)).toEqual(p);
    expect(readPreviewToken(token, at + 30 * 60_000, env)).toBeNull();
    const [body, mac] = token.split(".");
    const other = Buffer.from(JSON.stringify(["klinik-lain", p.key, 1, 4e9])).toString("base64url");
    for (const bad of ["", ".", body, `${other}.${mac}`, `${body}.${mac}x`, `${token}.x`, "a".repeat(500)]) expect(readPreviewToken(bad, at, env)).toBeNull();
    expect(readPreviewToken(previewToken(p, at, env), at, { BETTER_AUTH_SECRET: "y".repeat(32) })).toBeNull();
  });
  it("is an address of the booking host, or none without that host", () => {
    expect(previewUrl(p, { ...env, BOOKING_HOST: "booking.klinikmu.test", CLINIC_BASE_DOMAIN: "klinikmu.test" })).toMatch(/^https?:\/\/booking\.klinikmu\.test\/pratinjau\/[\w-]+\.[\w-]+$/);
    expect(previewUrl(p, env)).toBeNull();
  });
});
