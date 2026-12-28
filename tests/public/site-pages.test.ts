// The pages of the public site without a database: what buildPage leaves out and how the default design draws it, in every mood and for a small and a
// large clinic. leftOut is the same check a custom design has to pass (site-designs/_render.tsx).
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { appCsp } from "../../src/proxy";
import type { PublicDoctorDto } from "../../src/modules/public-site/doctors";
import { siteLinks } from "../../src/modules/public-site/links";
import { normalizeLook } from "../../src/modules/public-site/look";
import { askOf, buildPage, type PageAsk, type SiteInput } from "../../src/modules/public-site/pages";
import { branchLd, doctorLd, homeLd, pageWords } from "../../src/modules/public-site/structured";
import type { PublicBranchDto, PublicSiteDto, PublicTreatmentDto } from "../../src/modules/public-site/snapshot";
import { sitePageShown } from "../../src/modules/public-site/shown";
import { MOODS } from "../../src/site-designs/_contract";
import { leftOut, renderSitePage, workOut } from "../../src/site-designs/_render";
import { SiteRoot } from "../../src/site-designs/_root";
import { previewHref } from "../../src/app/(app)/situs/tampilan/preview";

vi.mock("server-only", () => ({}));
const shown = vi.hoisted(() => ({ site: {} as unknown, doctors: [] as unknown }));
vi.mock("../../src/modules/public-site/db", async (real) => ({ ...(await real<object>()), resolvePublicSiteBySlug: async () => shown.site }));
vi.mock("../../src/modules/public-site/doctors", async (real) => ({ ...(await real<object>()), resolvePublicDoctorsBySlug: async () => shown.doctors }));
vi.spyOn(console, "error").mockImplementation(() => {});

const branch = (slug: string, o: Partial<PublicBranchDto> = {}) => ({ slug, name: `Cabang ${slug}`, city: "Bandung", timezone: "Asia/Jakarta", address: `Jl. ${slug} No. 1, Bandung`, mapUrl: "https://maps.test/x", whatsapp: "6281234567890",
  hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "09:00", closes: "18:00" })), closures: [{ branchSlug: slug, date: "2026-12-31", opens: null, closes: null }], ...o }) as unknown as PublicBranchDto;
const treatment = (slug: string, o: Partial<PublicTreatmentDto> = {}) => {
  const tariff = o.tariff ?? { kind: "consult", text: "Harga dijelaskan saat konsultasi" };
  return { slug, name: `Perawatan ${slug}`, category: "facial", purpose: "Membersihkan pori.", performedBy: "Dokter", duration: "45 menit", downtime: null, sessions: null, contraindications: "Infeksi aktif di wajah.", bookable: true,
    heroPhoto: null, heroAlt: null, caption: null, branchSlugs: ["dago"], branchTariffs: [{ branchSlug: "dago", tariff }], ...o, tariff } as unknown as PublicTreatmentDto;
};
const legal = Object.fromEntries(["kebijakan-privasi", "syarat-ketentuan", "kebijakan-pembatalan"].map((kind) => [kind, { kind, version: 1, templateSha256: "", body: "Isi." }]));
const dto = (o: Partial<PublicSiteDto> = {}) => ({ brand: "Klinik Senja", slug: "senja", accent: null, heroPhoto: null, logo: null, oneLine: "Perawatan kulit.", builtAt: "2026-12-20T00:00:00Z", legalPages: legal, doctors: [],
  sections: { treatments: true, branches: true, doctors: true }, branches: [branch("dago")], treatments: [treatment("facial")], ...o }) as unknown as PublicSiteDto;
const doctor = (slug: string) => ({ slug, name: `dr. ${slug}`, title: null, branchSlugs: ["dago"], focusAreas: ["Jerawat"], scheduleSummary: null, photoUrl: null, sipNumbers: [{ branchSlug: "dago", branchName: "Cabang dago", sip: "SIP-1" }] }) as unknown as PublicDoctorDto;
const input = (o: Partial<PublicSiteDto> = {}, doctors: PublicDoctorDto[] = [], raw: Parameters<typeof normalizeLook>[0] = null): SiteInput =>
  ({ dto: dto(o), look: normalizeLook(raw), licences: {}, doctors, links: siteLinks(), now: new Date("2026-12-25T03:00:00Z") });
const large = input({
  branches: ["dago", "pasteur", "buahbatu"].map((s) => branch(s)),
  treatments: Array.from({ length: 12 }, (_, i) => treatment(`t${i}`, { category: i % 2 ? "facial" : "filler", branchSlugs: ["dago", "pasteur"], tariff: { kind: "amount", amount: 350000, text: "Rp350.000", note: "Termasuk konsultasi." } as never,
    branchTariffs: ["dago", "pasteur"].map((branchSlug) => ({ branchSlug, tariff: { kind: "amount", amount: 350000, text: "Rp350.000", note: "Termasuk konsultasi." } })) as never })),
}, ["ani", "budi", "citra"].map(doctor));
const empty = input({ treatments: [], branches: [branch("dago", { hours: [], closures: [], address: null, mapUrl: null, whatsapp: null })] });

const asks = (i: SiteInput): PageAsk[] => [{ page: "home" }, { page: "treatments" }, { page: "doctors" }, { page: "branches" }, ...i.dto.treatments.slice(0, 1).map((t) => ({ page: "treatment" as const, slug: t.slug })),
  ...i.doctors.slice(0, 1).map((d) => ({ page: "doctor" as const, slug: d.slug })), { page: "branch", slug: "dago" }];
const html = (i: SiteInput, ask: PageAsk) => { const m = buildPage(i, ask); return m && renderToStaticMarkup(el(SiteRoot, { mood: i.look.mood, accent: i.look.accent, bar: true, children: renderSitePage(m) })); };

describe("the default design", () => {
  it("says the next closure with its date and how many follow, never only that something will change", () => {
    const off = (date: string) => ({ branchSlug: "dago", date, opens: null, closes: null });
    expect(html(input(), { page: "home" })).toContain("Kamis, 31 Desember: Tutup sepanjang hari<");
    expect(html(input({ branches: [branch("dago", { closures: [off("2026-12-31"), off("2027-01-01")] as never }), branch("pasteur")] }), { page: "branches" })).toContain("Kamis, 31 Desember: Tutup sepanjang hari, dan 1 perubahan lain<");
  });
  it("sets a long title smaller so that no word breaks, says a branch with the clinic's name once, and links to no empty list", () => {
    const title = (brand: string) => /<h1([^>]*)>/.exec(html(input({ brand }), { page: "home" })!)![1];
    expect(title("Klinik Senja")).not.toContain("site-long");
    expect(title("Klinik Anggraini Kusumawardhani")).toContain("site-long");
    const bare = branch("dago", { name: "Klinik Senja", address: null, whatsapp: null, mapUrl: null, hours: [], closures: [] });
    const page = html(input({ treatments: [], branches: [bare] }), { page: "home" })!;
    expect(page.match(/>Klinik Senja</g)).toHaveLength(4); // header, title, its row under Cabang, footer
    expect(page).not.toContain("Lihat semua");
    expect(page).toMatch(/^<div[^>]*><a href="#isi"[^>]*>Langsung ke isi<\/a>/);
    expect(page).toContain('<main id="isi"');
  });
  it.each([["one branch", input({}, [doctor("ani")])], ["several branches", large], ["a clinic that just started", empty]])("%s: every page has what a patient must see, in every mood", (_n, base) => {
    for (const mood of MOODS) for (const ask of asks(base)) {
      const i = { ...base, look: { ...base.look, mood } };
      const model = buildPage(i, ask)!;
      const node = workOut(renderSitePage(model));
      expect(leftOut(model, node), `${mood} ${ask.page}`).toBeNull();
      const page = html(i, ask)!;
      expect(page, ask.page).not.toMatch(/<script|onclick=|undefined|NaN|\[object|—/);
      const ids = [...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size, `${ask.page} ids`).toBe(ids.length);
      for (const [, ref] of page.matchAll(/aria-labelledby="([^"]+)"/g)) expect(ids).toContain(ref);
    }
  });
  it("one h1 and no skipped heading level", () => {
    for (const ask of asks(large)) {
      const levels = [...html(large, ask)!.matchAll(/<h([1-6])[ >]/g)].map((m) => Number(m[1]));
      expect(levels.filter((l) => l === 1)).toHaveLength(1);
      levels.reduce((a, b) => { expect(b - a, `${ask.page} ${levels}`).toBeLessThanOrEqual(1); return b; });
    }
  });
  it("home follows the order of the clinic and leaves out what has nothing to show", () => {
    const at = (page: string) => ["perawatan", "dokter", "cabang", "cara"].filter((id) => page.includes(`<h2 id="${id}"`)).sort((a, b) => page.indexOf(`<h2 id="${a}"`) - page.indexOf(`<h2 id="${b}"`));
    expect(at(html({ ...large, look: normalizeLook({ order: ["cara", "cabang", "dokter", "perawatan"] }) }, { page: "home" })!)).toEqual(["cara", "cabang", "dokter", "perawatan"]);
    expect(at(html({ ...large, doctors: [], look: normalizeLook({ steps: false }) }, { page: "home" })!)).toEqual(["perawatan", "cabang"]);
  });
  it("a price that is not published is said once and never guessed; a treatment that is not bookable offers no Buat Janji of its own", () => {
    const one = html(input({ treatments: [treatment("a"), treatment("b")] }), { page: "treatments" })!;
    expect(one.match(/Harga dijelaskan saat konsultasi/g)).toHaveLength(1);
    expect(one).not.toMatch(/Rp/);
    const page = html(input({ treatments: [treatment("a", { bookable: false })] }), { page: "treatment", slug: "a" })!;
    expect(page).toContain("Tanyakan jadwal lewat WhatsApp");
    expect(page).not.toContain("layanan=a");
    expect(page).toContain("/booking?tanpa=a"); // the bar's Buat Janji: the booking page says that this one is not booked online
  });
});

describe("where a treatment is given", () => {
  it("says the address and today's hours of each branch beside its Buat Janji", () => {
    const page = html(large, { page: "treatment", slug: "t0" })!;
    const row = page.slice(page.indexOf('id="tersedia-di-cabang"'), page.indexOf("<footer"));
    expect(row).toContain("Jl. dago No. 1, Bandung");
    expect(row).toContain("Buka hari ini 09.00 sampai 18.00");
  });
});

describe("what is not public has no page", () => {
  it("hidden sections and unknown names", () => {
    const hidden = input({ sections: { treatments: false, branches: false, doctors: false } }, [doctor("ani")]);
    for (const ask of asks(input({}, [doctor("ani")])).slice(1)) expect(buildPage(hidden, ask), ask.page).toBeNull();
    for (const page of ["treatment", "doctor", "branch"] as const) expect(buildPage(large, { page, slug: "tidak-ada" })).toBeNull();
  });
  it("the proxy knows the same before a page starts (a streamed page cannot send a 404)", async () => {
    const paths = ["/perawatan", "/perawatan/t1", "/perawatan/x", "/dokter", "/dokter/ani", "/dokter/x", "/cabang", "/cabang/dago", "/cabang/x"];
    for (const sections of [large.dto.sections, { treatments: false, doctors: false, branches: false }, { ...large.dto.sections, doctors: false }]) for (const path of paths) {
      const i = { ...large, dto: { ...large.dto, sections } };
      shown.site = { state: "published", dto: i.dto }; shown.doctors = large.doctors;
      expect(await sitePageShown("senja", path, {} as never), path).toBe(buildPage(i, askOf(path.split("/").slice(1)) as PageAsk) !== null);
    }
    shown.site = { state: "not_found" };
    expect(await sitePageShown("senja", "/perawatan", {} as never)).toBe(false);
    expect(await sitePageShown("senja", "/kebijakan-privasi", {} as never)).toBe(true); // the policies read the clinic themselves
  });
  it("paths of the previews", () => {
    expect(askOf([])).toEqual({ page: "home" });
    expect(askOf(["perawatan"], "facial")).toEqual({ page: "treatments", category: "facial" });
    expect(askOf(["dokter", "ani"])).toEqual({ page: "doctor", slug: "ani" });
    expect(askOf(["booking"])).toBe("ours");
    for (const path of [["perawatan", "a", "b"], ["booking", "x"], ["constructor"], ["situs"]]) expect(askOf(path)).toBeNull();
  });
});

describe("structured data and titles", () => {
  const url = (p: string) => `https://senja.klinikmu.test${p}`;
  it("one place carries its own hours and closed days; no review and no rating", () => {
    const ld = JSON.stringify(homeLd(dto(), url));
    expect(ld).toContain('"dayOfWeek":"Monday"');
    expect(ld).toContain('"validFrom":"2026-12-31"');
    expect(ld).not.toMatch(/Review|Rating|priceRange/);
    expect(JSON.stringify(branchLd(dto(), dto().branches[0], url))).toContain('"BreadcrumbList"');
  });
  it("a doctor's own words are no medicalSpecialty, and a branch with the clinic's name does not get it twice", () => {
    const ld = JSON.stringify(doctorLd(dto(), doctor("ani"), url));
    expect(ld).toContain('"@type":"Physician"');
    expect(ld).not.toMatch(/medicalSpecialty|Jerawat/);
    const named = branch("dago", { name: "Klinik Senja Dago" });
    expect(JSON.stringify(branchLd(dto(), named, url))).toContain('"name":"Klinik Senja Dago"');
    expect(JSON.stringify(branchLd(dto(), branch("dago"), url))).toContain('"name":"Klinik Senja, Cabang dago"');
  });
  it("names the city only when it is known", () => {
    expect(pageWords(dto(), "Bandung").home.title).toBe("Klinik Senja, klinik kecantikan di Bandung");
    expect(pageWords(dto(), null).home.title).toBe("Klinik Senja, klinik kecantikan");
  });
});

describe("the preview in its frame", () => {
  it("keeps the choices in every link, and the category beside them", () => {
    const v = normalizeLook({ mood: "tegas", order: ["cabang"], accent: "#8C4A5B", steps: false });
    const u = new URL(previewHref("/perawatan?kategori=facial", v), "https://app.test");
    expect(u.pathname).toBe("/situs/pratinjau/perawatan");
    expect(Object.fromEntries(u.searchParams)).toEqual({ kategori: "facial", suasana: "tegas", sampul: "foto", urutan: "cabang,perawatan,dokter,cara", cara: "0", warna: "#8C4A5B" });
    expect(previewHref("/", v)).toMatch(/^\/situs\/pratinjau\?/);
  });
  it("only this page may be framed, and only by the app itself", () => {
    expect(appCsp("n")).toContain("frame-ancestors 'none'");
    expect(appCsp("n", true)).toContain("frame-ancestors 'self'");
  });
});
