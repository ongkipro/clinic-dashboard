// Structured data (schema.org) of the public clinic site: only facts that stand on the page (CLINIC-SITE.md 7). Never Review, AggregateRating, or a
// price that is not published. `url` turns a path into the full address on the clinic's main host.
import { cityOf, LEGAL_TITLE, type SiteInput } from "./pages";
import type { PublicDoctorDto } from "./doctors";
import { toTreatmentJsonLd } from "./rules/rules";
import { lowestTariff, type PublicBranchDto, type PublicSiteDto, type PublicTreatmentDto } from "./snapshot";

type Url = (path: string) => string;
type Ld = Record<string, unknown>;
const CONTEXT = "https://schema.org";
// schema.org day names by EXTRACT(DOW) weekday (0 = Minggu)
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/** A branch that carries the clinic's name already is not given it twice. */
const branchName = (dto: PublicSiteDto, b: PublicBranchDto) => (b.name.startsWith(dto.brand) ? b.name : `${dto.brand}, ${b.name}`);
const clinicId = (url: Url) => `${url("/")}#klinik`;

function crumbs(url: Url, trail: [string, string][]): Ld {
  return { "@type": "BreadcrumbList", itemListElement: trail.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: url(path) })) };
}

export function homeLd(dto: PublicSiteDto, url: Url, cover: string | null = null): Ld {
  const clinic = {
    "@type": "MedicalClinic", "@id": clinicId(url), name: dto.brand, url: url("/"), description: dto.oneLine ?? undefined,
    logo: dto.logo ? url(dto.logo) : undefined, image: cover ? url(cover) : undefined,
    // one place: its own facts; several: each branch has its entry on its own page
    ...(!dto.sections.branches ? {} : dto.branches.length === 1 ? place(dto.branches[0]) : { subOrganization: dto.branches.map((b) => ({ "@type": "MedicalClinic", "@id": `${url(`/cabang/${b.slug}`)}#cabang`, name: branchName(dto, b), url: url(`/cabang/${b.slug}`), address: address(b) })) }),
  };
  return { "@context": CONTEXT, "@graph": [
    clinic,
    { "@type": "WebSite", name: dto.brand, url: url("/"), inLanguage: "id-ID", publisher: { "@id": clinicId(url) } },
  ] };
}

const address = (b: PublicBranchDto) => (b.address ? { "@type": "PostalAddress", streetAddress: b.address, ...(b.city && b.city !== b.name ? { addressLocality: b.city } : {}), addressCountry: "ID" } : undefined);
// A special date replaces the whole weekday. Subtract every pause from its published shifts (local HH:MM).
function specialHours(b: PublicBranchDto, date: string) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  let shifts = b.hours.filter((h) => h.weekday === weekday);
  for (const pause of b.closures) {
    if (pause.date !== date) continue;
    const { opens, closes } = pause;
    if (!opens || !closes) {
      shifts = [];
      break;
    }
    shifts = shifts.flatMap((h) => {
      if (h.closes <= opens || h.opens >= closes) return [h];
      return [...(h.opens < opens ? [{ ...h, closes: opens }] : []), ...(closes < h.closes ? [{ ...h, opens: closes }] : [])];
    });
  }
  // A partial pause alone tells us nothing about a clinic that publishes no weekly hours.
  if (!b.hours.length && !b.closures.some((c) => c.date === date && (!c.opens || !c.closes))) return [];
  return (shifts.length ? shifts : [{ opens: "00:00", closes: "00:00" }]).map(({ opens, closes }) =>
    ({ "@type": "OpeningHoursSpecification", opens, closes, validFrom: date, validThrough: date }));
}

function place(b: PublicBranchDto): Ld {
  const special = [...new Set(b.closures.map((c) => c.date))].flatMap((date) => specialHours(b, date));
  return {
    address: address(b), telephone: b.whatsapp ? `+${b.whatsapp}` : undefined, hasMap: b.mapUrl ?? undefined,
    openingHoursSpecification: b.hours.length > 0 ? b.hours.map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: DAY[h.weekday], opens: h.opens, closes: h.closes })) : undefined,
    specialOpeningHoursSpecification: special.length > 0 ? special : undefined,
  };
}

export function branchLd(dto: PublicSiteDto, b: PublicBranchDto, url: Url): Ld {
  const path = `/cabang/${b.slug}`;
  return { "@context": CONTEXT, "@graph": [
    { "@type": "MedicalClinic", "@id": `${url(path)}#cabang`, name: branchName(dto, b), url: url(path), parentOrganization: { "@id": clinicId(url) }, ...place(b) },
    crumbs(url, [["Beranda", "/"], ["Cabang", "/cabang"], [b.name, path]]),
  ] };
}

export function sectionLd(name: string, path: string, url: Url): Ld {
  return { "@context": CONTEXT, "@graph": [crumbs(url, [["Beranda", "/"], [name, path]])] };
}

export function treatmentLd(dto: PublicSiteDto, t: PublicTreatmentDto, url: Url): Ld {
  const path = `/perawatan/${t.slug}`;
  const id = `${url(path)}#perawatan`;
  const { tariff, from } = lowestTariff(t);
  const amounts = t.branchTariffs.flatMap((b) => (b.tariff.kind === "amount" ? [b.tariff.amount] : []));
  // The page lists the price of each branch only while the clinic shows its branches; otherwise the highest price stands nowhere on it.
  const allPriced = dto.sections.branches && amounts.length === t.branchTariffs.length;
  // schema.org gives a MedicalProcedure neither a provider nor a price: the clinic has the service, and makes the offer.
  const clinic: Ld = {
    "@type": "MedicalClinic", "@id": clinicId(url), name: dto.brand, url: url("/"), availableService: { "@id": id },
    ...(tariff.kind === "amount" ? { makesOffer: {
      ...(from
        ? { "@type": "AggregateOffer", lowPrice: tariff.amount, ...(allPriced ? { highPrice: Math.max(...amounts), offerCount: amounts.length } : {}) }
        : { "@type": "Offer", price: tariff.amount }),
      priceCurrency: "IDR",
      itemOffered: { "@type": "Service", name: t.name, url: url(path) },
    } } : {}),
  };
  return { "@context": CONTEXT, "@graph": [{ ...toTreatmentJsonLd(t, url(path)), "@id": id, ...(t.heroPhoto ? { image: url(t.heroPhoto) } : {}) }, clinic, crumbs(url, [["Beranda", "/"], ["Perawatan", "/perawatan"], [t.name, path]])] };
}

export function doctorLd(dto: PublicSiteDto, d: PublicDoctorDto, url: Url): Ld {
  const path = `/dokter/${d.slug}`;
  return { "@context": CONTEXT, "@graph": [
    {
      // Physician is a MedicalOrganization, not a Person (worksFor and jobTitle). No medicalSpecialty: the focus is free Indonesian text, schema.org takes only its own list.
      "@type": "Physician", name: d.name, url: url(path),
      memberOf: { "@type": "MedicalClinic", "@id": clinicId(url), name: dto.brand },
    },
    crumbs(url, [["Beranda", "/"], ["Dokter", "/dokter"], [d.name, path]]),
  ] };
}

const list = new Intl.ListFormat("id", { type: "conjunction" });
const named = (parts: (string | false)[]) => list.format(parts.filter((p): p is string => p !== false));

/** Title and description of each page: {Perawatan} di {Klinik}, {Kota}. The city only when it is one and the clinic shows its branches. A description names
    only what its page has: no "janji temu" while no booking can be finished, no schedule, map or hours that are not there. */
export function pageWords({ dto, bookingOpen }: Pick<SiteInput, "dto" | "bookingOpen">) {
  const city = cityOf(dto), { sections } = dto;
  const at = city ? `${dto.brand}, ${city}` : dto.brand;
  const home = named([sections.treatments && dto.treatments.length > 0 && "perawatan", sections.branches && "cabang", bookingOpen && "janji temu"]);
  return {
    home: { title: city ? `${dto.brand}, klinik kecantikan di ${city}` : `${dto.brand}, klinik kecantikan`, description: dto.oneLine ?? (home ? `Informasi ${home} ${dto.brand}.` : `${dto.brand}, klinik kecantikan.`) },
    treatments: { title: `Perawatan di ${at}`, description: `Daftar perawatan di ${dto.brand}${dto.treatments.length > 0 ? `: ${named(["tujuan", dto.treatments.some((t) => t.duration) && "durasi"])}` : ""}.` },
    treatment: (t: PublicTreatmentDto) => {
      const its = cityOf(dto, t.branchSlugs);
      return { title: `${t.name} di ${its ? `${dto.brand}, ${its}` : dto.brand}`, description: `${t.name} di ${dto.brand}. ${t.purpose}` };
    },
    doctors: (shown: readonly PublicDoctorDto[]) => {
      const has = named([shown.some((d) => d.scheduleSummary) && "jadwal", shown.some((d) => d.sipNumbers.length > 0) && "nomor SIP"]);
      return { title: `Dokter di ${at}`, description: `Dokter yang praktik di ${dto.brand}${has && `, dengan ${has}`}.` };
    },
    doctor: (d: PublicDoctorDto) => ({ title: `${d.name} di ${dto.brand}`, description: `Profil ${d.scheduleSummary ? "dan jadwal praktik " : ""}${d.name} di ${dto.brand}.` }),
    branches: { title: `Cabang ${at}`, description: `${sentence(named([dto.branches.some((b) => b.address) && "alamat", dto.branches.some((b) => b.hours.length > 0) && "jam buka"]) || "daftar")} cabang ${dto.brand}.` },
    branch: (b: PublicBranchDto) => {
      const has = named([b.hours.length > 0 && "jam buka", b.mapUrl !== null && "peta", bookingOpen && "janji temu"]);
      const title = b.name.startsWith(dto.brand) ? b.name : `${b.name}, ${dto.brand}`;
      return { title, description: [b.address ? `${b.name}: ${b.address}.` : `${title}.`, has && `${sentence(has)}.`].filter(Boolean).join(" ") };
    },
  };
}
const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);
export const legalWords = (dto: PublicSiteDto, kind: keyof typeof LEGAL_TITLE) => ({ title: `${LEGAL_TITLE[kind]}, ${dto.brand}`, description: `${LEGAL_TITLE[kind]} ${dto.brand}.` });
