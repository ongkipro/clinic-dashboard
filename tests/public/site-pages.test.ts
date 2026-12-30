// The pages of the public site without a database: what buildPage leaves out and how the default design draws it, in every mood and for a small and a
// large clinic. leftOut is the same check a custom design has to pass (site-designs/_render.tsx).
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { appCsp } from "../../src/proxy";
import Home, { generateMetadata as homeMeta } from "../../src/app/(public)/[slug]/page";
import TreatmentsPageRoute from "../../src/app/(public)/[slug]/perawatan/page";
import DoctorsPageRoute from "../../src/app/(public)/[slug]/dokter/page";
import BranchesPageRoute from "../../src/app/(public)/[slug]/cabang/page";
import { generateMetadata as treatmentMeta } from "../../src/app/(public)/[slug]/perawatan/[treatment]/page";
import { GET as sitemap } from "../../src/app/(public)/[slug]/sitemap.xml/route";
import KlinikMuClinicSite from "../../src/app/klinikmu/situs-klinik/page";
import KlinikMuContact from "../../src/app/klinikmu/kontak/page";
import type { PublicDoctorDto } from "../../src/modules/public-site/doctors";
import { channelOf, keepChannel, siteLinks } from "../../src/modules/public-site/links";
import { normalizeLook } from "../../src/modules/public-site/look";
import { askOf, buildPage, fixedSiteInfo, type PageAsk, type SiteInput } from "../../src/modules/public-site/pages";
import { branchLd, doctorLd, homeLd, legalWords, pageWords, treatmentLd } from "../../src/modules/public-site/structured";
import { applyLiveBranchOverlay, type PublicBranchDto, type PublicSiteDto, type PublicTreatmentDto } from "../../src/modules/public-site/snapshot";
import { sitePageShown } from "../../src/modules/public-site/shown";
import { MOODS } from "../../src/site-designs/_contract";
import { hasBar } from "../../src/site-designs/_parts/frame";
import { drawPage, leftOut, renderSitePage, workOut } from "../../src/site-designs/_render";
import { SiteRoot } from "../../src/site-designs/_root";
import { previewHref } from "../../src/app/(app)/situs/tampilan/preview";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (real) => ({ ...(await real<object>()), connection: async () => {} }));
vi.mock("../../src/modules/org/context/store", async (real) => ({ ...(await real<object>()), appPool: async () => ({}) }));
vi.mock("../../src/modules/public-site/booking/open", () => ({ onlineBookingOpen: async () => false }));
vi.mock("../../src/modules/public-site/hosts", async (real) => {
  const hosts = await real<typeof import("../../src/modules/public-site/hosts")>();
  return {
    ...hosts,
    resolveHostName: async () => ({ main: { kind: "own", name: "senja.test" } }),
    siteUrl: (main: Parameters<typeof hosts.siteUrl>[0], path: string) => hosts.siteUrl(main, path, { CLINIC_SITE_DOMAIN: "clinics.test" }),
  };
});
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
  ({ dto: dto(o), look: normalizeLook(raw), licences: {}, doctors, links: siteLinks(), bookingOpen: true, now: new Date("2026-12-25T03:00:00Z") });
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
  it("does not preload a directory of portraits, but prioritises the profile photo", () => {
    const doctors = Array.from({ length: 20 }, (_, i) => ({ ...doctor(`nama${i}`), photoUrl: `/api/v1/public/doctor-photo/senja/nama${i}?v=123` }));
    const clinic = input({}, doctors);
    const list = html(clinic, { page: "doctors" })!;
    expect(list.match(/<img [^>]*loading="lazy"/g)).toHaveLength(20);
    expect(list).not.toMatch(/<link [^>]*as="image"/);
    const profile = html(clinic, { page: "doctor", slug: doctors[0].slug })!;
    expect(profile).toMatch(/<img [^>]*fetchPriority="high"/i);
    expect(profile).not.toContain('loading="lazy"');
  });
  it("prioritises the hero photo on the treatment detail page", () => {
    const withPhoto = input({ treatments: [treatment("facial", { heroPhoto: "/media/public/senja/abc.webp", heroAlt: "Ruang facial" })] });
    const detail = html(withPhoto, { page: "treatment", slug: "facial" })!;
    expect(detail).toMatch(/<img [^>]*fetchPriority="high"/i);
    expect(detail).not.toContain('loading="lazy"');
  });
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

describe("search and sharing on the clinic's own domain", () => {
  const ctx = { params: Promise.resolve({ slug: "senja", treatment: "facial" }) };
  const photo = `/media/public/senja/${"a".repeat(64)}.jpg`;
  it("names the website on the canonical host and connects it to the clinic", () => {
    const home = homeLd(dto(), (p) => `https://senja.test${p}`);
    expect(home["@graph"]).toContainEqual({
      "@type": "WebSite", name: "Klinik Senja", url: "https://senja.test/", inLanguage: "id-ID", publisher: { "@id": "https://senja.test/#klinik" },
    });
  });
  it("an illustration instead of the uploaded cover keeps that photo out of home JSON-LD and share metadata", async () => {
    const page = async (cover: string) => {
      shown.site = { state: "published", dto: dto({ heroPhoto: photo }), look: normalizeLook({ cover }), licences: {} };
      return { ld: JSON.stringify((await Home(ctx)).props.ld), meta: await homeMeta(ctx) };
    };
    const asPhoto = await page("foto");
    expect(asPhoto.ld).toContain(`https://senja.test${photo}`);
    expect(asPhoto.meta.openGraph?.images).toEqual([{ url: `https://senja.test${photo}`, alt: "Suasana Klinik Senja" }]);
    const asDrawing = await page("gambar");
    expect(asDrawing.ld).not.toContain(photo);
    expect(JSON.stringify(asDrawing.meta.openGraph?.images)).not.toContain(photo);
    expect(JSON.stringify(asDrawing.meta.openGraph?.images)).toMatch(/\/media\/public\/senja\/[0-9a-f]{64}\.png/);
  });
  it("shares the treatment's reviewed alternative text on its own photo, and no blank one", async () => {
    const heroAlt = "Ruang perawatan dengan tempat tidur putih";
    shown.site = { state: "published", dto: dto({ treatments: [treatment("facial", { heroPhoto: photo, heroAlt })] }), look: normalizeLook(null), licences: {} };
    const meta = await treatmentMeta(ctx);
    expect(meta.alternates?.canonical).toBe("https://senja.test/perawatan/facial");
    expect(meta.openGraph?.images).toEqual([{ url: `https://senja.test${photo}`, alt: heroAlt }]);
    shown.site = { state: "published", dto: dto({ treatments: [treatment("facial", { heroPhoto: photo, heroAlt: null })] }), look: normalizeLook(null), licences: {} };
    const bare = await treatmentMeta(ctx);
    expect(bare.openGraph?.images).toEqual([{ url: `https://senja.test${photo}` }]);
  });
  it("emits BreadcrumbList JSON-LD on clinic index pages (/perawatan, /dokter, /cabang)", async () => {
    shown.site = { state: "published", dto: dto(), look: normalizeLook(null), licences: {} };
    shown.doctors = [doctor("ani")];
    const check = (ld: unknown, name: string, path: string) => expect(ld).toEqual({
      "@context": "https://schema.org",
      "@graph": [{ "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "Beranda", item: "https://senja.test/" },
        { "@type": "ListItem", position: 2, name, item: `https://senja.test${path}` },
      ] }],
    });
    check((await TreatmentsPageRoute({ params: ctx.params, searchParams: Promise.resolve({}) })).props.ld, "Perawatan", "/perawatan");
    check((await DoctorsPageRoute(ctx)).props.ld, "Dokter", "/dokter");
    check((await BranchesPageRoute(ctx)).props.ld, "Cabang", "/cabang");
  });
  it("KlinikMu /situs-klinik breadcrumb JSON-LD matches visible Fitur > Situs Klinik trail and /kontak links to #website", async () => {
    vi.stubEnv("SITE_HOST", "klinikmu.test");
    try {
      const ldOf = (markup: string) => JSON.parse(/<script type="application\/ld\+json">([^<]+)<\/script>/.exec(markup)![1])["@graph"] as Record<string, unknown>[];
      const [situsCrumbs] = ldOf(renderToStaticMarkup(await KlinikMuClinicSite()));
      expect(situsCrumbs).toEqual({
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "KlinikMu", item: "https://klinikmu.test/" },
          { "@type": "ListItem", position: 2, name: "Fitur", item: "https://klinikmu.test/fitur" },
          { "@type": "ListItem", position: 3, name: "Situs Klinik", item: "https://klinikmu.test/situs-klinik" },
        ],
      });
      const kontakGraph = ldOf(renderToStaticMarkup(await KlinikMuContact()));
      expect(kontakGraph).toContainEqual({
        "@type": "ContactPage", name: "Kontak KlinikMu", inLanguage: "id-ID", url: "https://klinikmu.test/kontak", isPartOf: { "@id": "https://klinikmu.test/#website" },
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("dates only the three policies whose effective date is printed, in Jakarta", async () => {
    shown.site = { state: "published", dto: dto({ builtAt: "2026-12-20T18:00:00Z" }) };
    shown.doctors = [doctor("ani")];
    const xml = await (await sitemap(new Request("https://senja.test/sitemap.xml"), ctx)).text();
    expect(xml).toContain("<loc>https://senja.test/dokter/ani</loc></url>");
    expect(xml).not.toContain("/booking");
    expect(xml.match(/<lastmod>/g)).toHaveLength(3);
    for (const kind of Object.keys(legal)) expect(xml).toContain(`<loc>https://senja.test/${kind}</loc><lastmod>2026-12-21</lastmod>`);
  });
});

describe("structured data and titles", () => {
  const url = (p: string) => `https://senja.klinikmu.test${p}`;
  it("a lunch break overrides the weekly hours with both remaining intervals on that date only", () => {
    const b = branch("dago", { closures: [
      { date: "2026-12-31", opens: "12:00", closes: "13:00" },
      { date: "2026-12-31", opens: "16:00", closes: "19:00" },
      { date: "2027-01-01", opens: "08:00", closes: "19:00" },
    ] });
    const on = (date: string, opens: string, closes: string) => ({ "@type": "OpeningHoursSpecification", validFrom: date, validThrough: date, opens, closes });
    const [place] = branchLd(dto(), b, url)["@graph"] as Record<string, unknown>[];
    expect(place.specialOpeningHoursSpecification).toEqual([
      on("2026-12-31", "09:00", "12:00"), on("2026-12-31", "13:00", "16:00"), on("2027-01-01", "00:00", "00:00"),
    ]);
  });
  it("uses the physician's clinic membership without Person-only properties", () => {
    const [profile] = doctorLd(dto(), { ...doctor("ani"), title: "Dokter" }, url)["@graph"] as Record<string, unknown>[];
    expect(profile).toMatchObject({ "@type": "Physician", name: "dr. ani", memberOf: { "@id": url("/#klinik"), name: "Klinik Senja" } });
    expect(profile).not.toHaveProperty("worksFor");
    expect(profile).not.toHaveProperty("jobTitle");
  });
  it("does not repeat a branch's brand in the search title or description", () => {
    const words = pageWords(input()).branch(branch("dago", { name: "Klinik Senja Dago", address: null }));
    expect(words.title).toBe("Klinik Senja Dago");
    expect(words.description).toBe("Klinik Senja Dago. Jam buka, peta, dan janji temu.");
  });
  it("keeps the end of the reviewed purpose even if a qualifier crosses character 155", () => {
    const purpose = "Membantu membersihkan pori dan merawat kulit wajah sesuai kebutuhan yang dinilai dokter saat konsultasi. Perawatan ini tidak untuk semua kondisi kulit.";
    expect(pageWords(input()).treatment(treatment("facial", { purpose })).description).toContain(purpose);
  });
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
    expect(pageWords(input()).home.title).toBe("Klinik Senja, klinik kecantikan di Bandung");
    expect(pageWords(input({ branches: [branch("dago"), branch("bsd", { city: "Tangerang" })] })).home.title).toBe("Klinik Senja, klinik kecantikan");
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

describe("while no code can be sent (B1)", () => {
  const closed = (i: SiteInput): SiteInput => ({ ...i, bookingOpen: false });
  const two = input({ branches: [branch("dago", { whatsapp: null }), branch("pasteur", { whatsapp: "6281299990000" })], treatments: [treatment("facial", { branchSlugs: ["pasteur"], branchTariffs: [{ branchSlug: "pasteur", tariff: { kind: "consultation", text: "Harga dijelaskan saat konsultasi" } }] })] }, [doctor("ani")]);
  const mute = input({ branches: [branch("dago", { whatsapp: null })] }, [doctor("ani")]);
  it.each([["default", null], ["contoh-studio", { key: "contoh-studio", contract: 1 }]] as const)("%s: WhatsApp takes the place of Buat Janji on every page; without a number no button at all", (_n, design) => {
    const draw = (i: SiteInput, ask: PageAsk) => { const m = buildPage(i, ask)!; const d = drawPage(m, design); expect(d.reason, ask.page).toBeNull(); return renderToStaticMarkup(el(SiteRoot, { mood: "tenang", accent: i.look.accent, bar: hasBar(m.site), children: d.node })); };
    for (const ask of asks(two)) {
      const page = draw(closed(two), ask);
      expect(page, ask.page).not.toMatch(/\/booking|Masukkan kode/);
      expect(page.replaceAll("Buat Janji lewat WhatsApp", ""), ask.page).not.toContain("Buat Janji");
      expect(page).toMatch(/<nav aria-label="Hubungi klinik"[^>]*><a href="https:\/\/wa\.me\/6281299990000/);
      for (const [, href] of page.matchAll(/href="(https:\/\/wa\.me\/[^"]+)"/g)) {
        expect(decodeURIComponent(href), ask.page).not.toMatch(/Perawatan facial|facial/i);
      }
      expect(draw(two, ask), ask.page).toMatch(/<nav aria-label="Buat janji atau hubungi klinik"[^>]*><a href="\/booking/);
    }
    for (const ask of asks(mute)) {
      const page = draw(closed(mute), ask);
      expect(page, ask.page).not.toMatch(/\/booking|wa\.me|Buat Janji|WhatsApp|class="fixed inset-x-0/);
      if (ask.page !== "treatments" && ask.page !== "doctors") expect(page, ask.page).toContain("Buka hari ini 09.00 sampai 18.00");
      expect(page, ask.page).toContain("Jl. dago No. 1, Bandung");
    }
  });
  it("takes the number of the fitting branch, names it or asks Cabang, hides hidden branches, and keeps policies neutral", () => {
    const wide = input({ branches: [branch("dago"), branch("pasteur", { whatsapp: "6281299990000" })], treatments: [treatment("facial", { branchSlugs: ["pasteur"], branchTariffs: [] })] }, [{ ...doctor("ani"), branchSlugs: ["pasteur"] }]);
    for (const ask of [{ page: "treatment", slug: "facial" }, { page: "doctor", slug: "ani" }, { page: "branch", slug: "pasteur" }] as const) {
      const wa = buildPage(closed(wide), ask)!.site.whatsapp!;
      expect(wa.href, ask.page).toContain("6281299990000");
      expect(wa.label, ask.page).toBe("Buat Janji lewat WhatsApp");
      expect(decodeURIComponent(wa.href), ask.page).toContain("membuat janji di Cabang pasteur.");
      expect(decodeURIComponent(wa.href), ask.page).not.toMatch(/facial|ani/i);
    }
    const homeTwo = decodeURIComponent(buildPage(closed(wide), { page: "home" })!.site.whatsapp!.href);
    expect(homeTwo).toContain("Halo Klinik Senja, saya ingin membuat janji.\nCabang:\nNama:\nNomor HP:\nHari dan jam yang saya inginkan:");
    const hiddenOne = decodeURIComponent(buildPage(closed(input({ sections: { treatments: true, branches: false, doctors: true } })), { page: "home" })!.site.whatsapp!.href);
    expect(hiddenOne).not.toMatch(/dago|Cabang:/);
    const hiddenTwo = decodeURIComponent(buildPage(closed(input({ sections: { treatments: true, branches: false, doctors: true }, branches: [branch("dago"), branch("pasteur")] })), { page: "treatment", slug: "facial" })!.site.whatsapp!.href);
    expect(hiddenTwo).toContain("Cabang:");
    expect(hiddenTwo).not.toMatch(/dago|pasteur/i);
    expect(fixedSiteInfo(closed(wide), "legal")).toMatchObject({ book: null, whatsapp: { label: "Tanya lewat WhatsApp" } });
  });
  it("a design that leaves the WhatsApp button out is not drawn", () => {
    const m = buildPage(closed(two), { page: "branches" })!;
    expect(leftOut(m, el("main", null, el("h1", null, m.site.brand), m.site.legal.map((l) => el("a", { key: l.href, href: l.href }))))).toBe("whatsapp");
  });
});

describe("prices that differ by branch (B4)", () => {
  const rp = (amount: number) => ({ kind: "amount", amount, text: `Rp${amount / 1000}.000`, note: null }) as const;
  const ask = { kind: "consultation", text: "Harga dijelaskan saat konsultasi" } as const;
  const at = (dago: unknown, pasteur: unknown) => input({ branches: [branch("dago"), branch("pasteur")],
    treatments: [treatment("facial", { branchSlugs: ["dago", "pasteur"], tariff: dago as never, branchTariffs: [{ branchSlug: "dago", tariff: dago }, { branchSlug: "pasteur", tariff: pasteur }] as never })] });
  const card = (i: SiteInput) => { const m = buildPage(i, { page: "home" })!; return m.page === "home" ? m.treatments[0].price : null; };
  it("says the lowest with 'Mulai dari' and keeps each branch exact on the treatment page", () => {
    const i = at(rp(500000), rp(350000));
    expect(card(i)).toBe("Mulai dari Rp350.000");
    const page = html(i, { page: "treatment", slug: "facial" })!;
    expect(page).toContain("Mulai dari Rp350.000");
    expect(page).toMatch(/>Rp500\.000</);
    expect(page).toMatch(/>Rp350\.000</);
  });
  it("one price everywhere is said plainly; a branch without a published price makes it 'Mulai dari'; none is the sentence", () => {
    expect(card(at(rp(350000), rp(350000)))).toBe("Rp350.000");
    expect(card(at(ask, rp(350000)))).toBe("Mulai dari Rp350.000");
    expect(card(at(ask, ask))).toBe(ask.text);
  });
  it("a branch that went offline takes its price with it, in a site published before this rule too", () => {
    const i = at(rp(350000), rp(500000));
    const dtoNow = applyLiveBranchOverlay(i.dto, new Set(["pasteur"]), [])!;
    const all = JSON.stringify([dtoNow, buildPage({ ...i, dto: dtoNow }, { page: "home" }), treatmentLd(dtoNow, dtoNow.treatments[0], (p) => p)]);
    expect(card({ ...i, dto: dtoNow })).toBe("Rp500.000");
    expect(all).not.toMatch(/350/);
  });
  it("structured data: the clinic has the service and makes the offer, the procedure carries no price (B8)", () => {
    const graph = (i: SiteInput) => (treatmentLd(i.dto, i.dto.treatments[0], (p) => `https://senja.test${p}`)["@graph"] as Record<string, unknown>[]);
    const [procedure, clinic] = graph(at(rp(500000), rp(350000)));
    expect(procedure).toMatchObject({ "@type": "MedicalProcedure", "@id": "https://senja.test/perawatan/facial#perawatan" });
    expect(Object.keys(procedure)).not.toEqual(expect.arrayContaining(["offers"]));
    expect(procedure).not.toHaveProperty("provider");
    expect(clinic).toMatchObject({ "@type": "MedicalClinic", availableService: { "@id": procedure["@id"] }, makesOffer: { "@type": "AggregateOffer", lowPrice: 350000, highPrice: 500000, offerCount: 2, priceCurrency: "IDR" } });
    // consultation at one branch: highPrice and offerCount are unknown and omitted
    const [, mixedClinic] = graph(at(ask, rp(350000)));
    expect(mixedClinic.makesOffer).toMatchObject({ "@type": "AggregateOffer", lowPrice: 350000, priceCurrency: "IDR" });
    expect(mixedClinic.makesOffer).not.toHaveProperty("highPrice");
    expect(mixedClinic.makesOffer).not.toHaveProperty("offerCount");
    // hidden branches: the page says "Mulai dari" the lowest price only, so neither the highest price nor the number of branches is told here
    const hiddenBranches = at(rp(500000), rp(350000));
    const [, hiddenClinic] = graph({ ...hiddenBranches, dto: { ...hiddenBranches.dto, sections: { treatments: true, branches: false, doctors: false } } });
    expect(hiddenClinic.makesOffer).toMatchObject({ "@type": "AggregateOffer", lowPrice: 350000, priceCurrency: "IDR" });
    expect(hiddenClinic.makesOffer).not.toHaveProperty("highPrice");
    expect(hiddenClinic.makesOffer).not.toHaveProperty("offerCount");
    // visible treatment photo is included on MedicalProcedure
    const photo = `/media/public/senja/${"b".repeat(64)}.jpg`;
    const [withImg] = treatmentLd(dto(), treatment("facial", { heroPhoto: photo }), (p) => `https://senja.test${p}`)["@graph"] as Record<string, unknown>[];
    expect(withImg).toMatchObject({ "@type": "MedicalProcedure", image: `https://senja.test${photo}` });
    expect(graph(at(rp(350000), rp(350000)))[1]).toMatchObject({ makesOffer: { "@type": "Offer", price: 350000 } });
    expect(graph(at(ask, ask))[1]).not.toHaveProperty("makesOffer");
  });
});

describe("nothing hidden, nothing promised", () => {
  it("the doctors' description names SIP and schedule only when one is shown (B5)", () => {
    const d = (o: object) => pageWords(input()).doctors([{ ...doctor("ani"), sipNumbers: [], ...o }]).description;
    expect(d({})).toBe("Dokter yang praktik di Klinik Senja.");
    expect(d({ scheduleSummary: "Senin" })).toBe("Dokter yang praktik di Klinik Senja, dengan jadwal.");
    expect(d({ scheduleSummary: "Senin", sipNumbers: doctor("ani").sipNumbers })).toBe("Dokter yang praktik di Klinik Senja, dengan jadwal dan nomor SIP.");
  });
  it("a clinic that hides its branches names no branch or address on a treatment, nor in structured data", () => {
    const i = input({ sections: { treatments: true, branches: false, doctors: false } });
    const m = buildPage(i, { page: "treatment", slug: "facial" })!;
    expect(JSON.stringify([m, homeLd(i.dto, (p) => p)])).not.toMatch(/Jl\. dago|\/cabang|Cabang dago/);
  });
});

describe("the sparse clinic: no photo, one treatment, one branch, no doctor, no price", () => {
  const sparse: SiteInput = { ...input({ oneLine: null, sections: { treatments: true, branches: true, doctors: false }, branches: [branch("dago", { address: null, mapUrl: null, whatsapp: null, hours: [], closures: [] })],
    treatments: [treatment("facial", { duration: null, performedBy: null as never, contraindications: null, category: null })] }), bookingOpen: false };
  it.each([["default", null], ["contoh-studio", { key: "contoh-studio", contract: 1 }]] as const)("%s: no empty box and no heading without content", (_n, design) => {
    for (const ask of asks(sparse).filter((a) => a.page !== "doctors")) {
      const d = drawPage(buildPage(sparse, ask)!, design);
      expect(d.reason).toBeNull();
      const page = renderToStaticMarkup(d.node as never);
      const bare = page.replace(/<div class="[^"]*empty:hidden[^"]*"><\/div>/g, "");
      expect(bare, ask.page).not.toMatch(/<(?:div|p|ul|ol|dl|section|aside|dd)(?: [^>]*)?><\/(?:div|p|ul|ol|dl|section|aside|dd)>/);
      expect(page, ask.page).not.toMatch(/Jam Buka|belum tersedia|Dokter<\/h2>|Hubungi/);
      expect(page.match(/<h2[^>]*>[^<]*<\/h2>\s*<\/div>\s*<\/div>\s*<\/section>/), ask.page).toBeNull();
    }
  });
  it("contoh-studio: without a price and a photo the title takes the freed columns and the time stands at the edge (CS-02)", () => {
    const page = renderToStaticMarkup(drawPage(buildPage(input(), { page: "home" })!, { key: "contoh-studio", contract: 1 }).node as never);
    expect(page).toContain("min-[900px]:col-span-10");
    expect(page).toMatch(/min-\[900px\]:text-right[^"]*">45 menit/);
  });
  it("contoh-studio: a treatment says address, hours and the ways to each branch, with the way back above (CS-03, CS-08)", () => {
    const page = renderToStaticMarkup(drawPage(buildPage(large, { page: "treatment", slug: "t0" })!, { key: "contoh-studio", contract: 1 }).node as never);
    const list = page.slice(page.indexOf('id="cabang-perawatan"'), page.indexOf("<footer"));
    for (const s of ["Jl. pasteur No. 1, Bandung", "Buka hari ini 09.00 sampai 18.00", 'aria-label="Peta Cabang pasteur"', 'aria-label="Buat Janji di Cabang pasteur"', "Rp350.000"]) expect(list).toContain(s);
    expect(page).toContain('aria-label="Breadcrumb"');
  });
});

describe("titles, descriptions, share data and structured data (outside review of wave 33)", () => {
  const url = (p: string) => `https://senja.test${p}`;
  const kinds = (i: SiteInput): Record<string, unknown> => {
    const w = pageWords(i), t = i.dto.treatments[0], d = i.doctors[0], b = i.dto.branches[0];
    return {
      home: [w.home, homeLd(i.dto, url)], treatments: w.treatments, treatment: [w.treatment(t), treatmentLd(i.dto, t, url)], doctors: w.doctors(i.doctors), doctor: [w.doctor(d), doctorLd(i.dto, d, url)],
      ...(i.dto.sections.branches ? { branches: w.branches, branch: [w.branch(b), branchLd(i.dto, b, url)] } : {}), legal: legalWords(i.dto, "kebijakan-privasi"),
    };
  };
  const sections = { treatments: true, branches: false, doctors: true };
  // a doctor with a licence number and a schedule, so that every place that could name a branch is filled
  const full = (o: Partial<PublicSiteDto> = {}) => input({ oneLine: null, ...o }, [{ ...doctor("ani"), scheduleSummary: "Senin" }]);

  it.each(Object.keys(kinds(full({ sections }))))("hidden branches: %s names no city, branch or address", (kind) => {
    expect(JSON.stringify(kinds(full())[kind]) + JSON.stringify(kinds(full()).home)).toMatch(/Bandung/); // the same clinic with its branches shown
    expect(JSON.stringify(kinds(full({ sections }))[kind])).not.toMatch(/Bandung|dago|[Cc]abang|Jl\./);
  });
  it.each([["default", null], ["contoh-studio", { key: "contoh-studio", contract: 1 }]] as const)("hidden branches: the pages of %s name none either, beside a licence number too", (_n, design) => {
    const i = full({ sections });
    for (const ask of asks(i).filter((a) => a.page !== "branches" && a.page !== "branch")) {
      const m = buildPage(i, ask)!;
      const page = renderToStaticMarkup(drawPage(m, design).node as never).replace(/ href="[^"]*"/g, ""); // the booking link carries the branch it is for
      expect(m.site.city, ask.page).toBeNull();
      expect(page, ask.page).not.toMatch(/Bandung|Cabang|Jl\./);
    }
    expect(html(i, { page: "doctor", slug: "ani" })).toMatch(/>Nomor SIP<\/dt><dd[^>]*>SIP-1</);
  });
  it("booking closed: no description speaks of janji temu; open, the home page and the branch do", () => {
    expect(JSON.stringify(kinds({ ...full(), bookingOpen: false }))).not.toMatch(/janji/i);
    expect(pageWords(full()).home.description).toBe("Informasi perawatan, cabang, dan janji temu Klinik Senja.");
    expect(pageWords(full()).branch(branch("dago")).description).toBe("Cabang dago: Jl. dago No. 1, Bandung. Jam buka, peta, dan janji temu.");
    expect(pageWords({ ...full(), bookingOpen: false }).branch(branch("dago")).description).toBe("Cabang dago: Jl. dago No. 1, Bandung. Jam buka dan peta.");
  });
  it("a description names only what is there: schedule, hours, map, treatments", () => {
    const w = pageWords({ ...full({ treatments: [], sections }), bookingOpen: false });
    expect(w.home.description).toBe("Klinik Senja, klinik kecantikan.");
    expect(w.treatments.description).toBe("Daftar perawatan di Klinik Senja.");
    expect(w.doctor(doctor("ani")).description).toBe("Profil dr. ani di Klinik Senja.");
    expect(w.doctor({ ...doctor("ani"), scheduleSummary: "Senin" }).description).toBe("Profil dan jadwal praktik dr. ani di Klinik Senja.");
    expect(w.branch(branch("dago", { address: null, mapUrl: null, hours: [] })).description).toBe("Cabang dago, Klinik Senja.");
    expect(html(input({}, [doctor("ani")]), { page: "doctors" })).not.toContain("jadwal praktik");
  });

  it("SP-13: treatment page shows Sebelum datang with days and medicine line, and draws nothing for old snapshots without preparation", () => {
    const without = html(input({ treatments: [treatment("facial")] }), { page: "treatment", slug: "facial" })!;
    expect(without).not.toContain("Sebelum datang");
    expect(without).not.toContain("Jangan menghentikan obat dari dokter");

    const withNoDot = html(input({ treatments: [treatment("facial", { preparation: "Mulai 3 hari sebelumnya. Jangan pakai retinol" })] }), { page: "treatment", slug: "facial" })!;
    expect(withNoDot).toContain("Sebelum datang");
    expect(withNoDot).toContain("Mulai 3 hari sebelumnya. Jangan pakai retinol. Jangan menghentikan obat dari dokter tanpa bertanya dulu ke dokter Anda.");

    const withDot = html(input({ treatments: [treatment("facial", { preparation: "Datang tanpa riasan." })] }), { page: "treatment", slug: "facial" })!;
    expect(withDot).toContain("Datang tanpa riasan. Jangan menghentikan obat dari dokter tanpa bertanya dulu ke dokter Anda.");
    expect(withDot).not.toContain("riasan..");
  });

  it("SP-09 (Row 11): ?sumber=instagram stays in every own link, Buat Janji, and category link once; unknown/none unchanged; canonical stays clean", async () => {
    expect(channelOf("instagram")).toBe("instagram");
    expect(channelOf("situs-instagram")).toBe("instagram");
    expect(channelOf("facebook")).toBeNull();
    expect(channelOf(null)).toBeNull();

    const links = siteLinks(keepChannel("instagram"));
    expect(links.home).toBe("/?sumber=instagram");
    expect(links.treatments).toBe("/perawatan?sumber=instagram");
    expect(links.category("facial")).toBe("/perawatan?kategori=facial&sumber=instagram");
    expect(links.booking({ page: "perawatan", treatment: "facial" })).toBe("/booking?layanan=facial&sumber=instagram");
    expect(links.legal("kebijakan-privasi")).toBe("/kebijakan-privasi?sumber=instagram");

    const plainLinks = siteLinks(keepChannel("tidak-dikenal"));
    expect(plainLinks.home).toBe("/");
    expect(plainLinks.booking({ page: "perawatan", treatment: "facial" })).toBe("/booking?layanan=facial&sumber=perawatan");
    expect(siteLinks(keepChannel(null)).home).toBe("/");

    // Render home model with keepChannel("instagram"): every internal href has sumber=instagram exactly once
    const i = { ...large, links: siteLinks(keepChannel("instagram")) };
    const homeHtml = html(i, { page: "home" })!;
    const internalHrefs = [...homeHtml.matchAll(/href="(\/[^"]*)"/g)]
      .map((m) => m[1].replaceAll("&amp;", "&"))
      .filter((u) => !u.startsWith("/#") && !u.startsWith("/media/"));
    expect(internalHrefs.length).toBeGreaterThan(5);
    for (const href of internalHrefs) {
      const u = new URL(href, "https://senja.test");
      expect(u.searchParams.getAll("sumber"), href).toEqual(["instagram"]);
    }
    const catHtml = html(i, { page: "treatments" })!;
    expect(catHtml).toContain("/perawatan?kategori=facial&amp;sumber=instagram");

    // Canonical metadata stays without ?sumber=
    shown.site = { state: "published", dto: dto(), look: normalizeLook(null), licences: {} };
    const meta = await homeMeta({ params: Promise.resolve({ slug: "senja" }) });
    expect(meta.alternates?.canonical).toBe("https://senja.test/");
  });

  it("SP-20 (Row 12a): step 3 on home says Kode dikirim without Kami", () => {
    const m = buildPage(input(), { page: "home" })!;
    expect(m.page === "home" && m.steps[2].text).toBe("Kode dikirim ke nomor WhatsApp Anda untuk memastikan janji ini milik Anda.");
    expect(html(input(), { page: "home" })).not.toContain("Kami mengirim kode");
  });
});
