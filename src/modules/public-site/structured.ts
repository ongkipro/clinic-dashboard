// Structured data (schema.org) of the public clinic site: only facts that stand on the page (CLINIC-SITE.md 7). Never Review, AggregateRating, or a
// price that is not published. `url` turns a path into the full address on the clinic's main host.
import { LEGAL_TITLE } from "./pages";
import type { PublicDoctorDto } from "./doctors";
import { toTreatmentJsonLd } from "./rules/rules";
import type { PublicBranchDto, PublicSiteDto, PublicTreatmentDto } from "./snapshot";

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

export function homeLd(dto: PublicSiteDto, url: Url): Ld {
  return {
    "@context": CONTEXT, "@type": "MedicalClinic", "@id": clinicId(url), name: dto.brand, url: url("/"), description: dto.oneLine ?? undefined,
    logo: dto.logo ? url(dto.logo) : undefined, image: dto.heroPhoto ? url(dto.heroPhoto) : undefined,
    // one place: its own facts; several: each branch has its entry on its own page
    ...(dto.branches.length === 1 ? place(dto.branches[0]) : dto.sections.branches ? { subOrganization: dto.branches.map((b) => ({ "@type": "MedicalClinic", "@id": `${url(`/cabang/${b.slug}`)}#cabang`, name: branchName(dto, b), url: url(`/cabang/${b.slug}`), address: address(b) })) } : {}),
  };
}

const address = (b: PublicBranchDto) => (b.address ? { "@type": "PostalAddress", streetAddress: b.address, ...(b.city && b.city !== b.name ? { addressLocality: b.city } : {}), addressCountry: "ID" } : undefined);
function place(b: PublicBranchDto): Ld {
  const special = b.closures.filter((c) => !c.opens || !c.closes).map((c) => ({ "@type": "OpeningHoursSpecification", opens: "00:00", closes: "00:00", validFrom: c.date, validThrough: c.date }));
  return {
    address: address(b), telephone: b.whatsapp ? `+${b.whatsapp}` : undefined, hasMap: b.mapUrl ?? undefined,
    openingHoursSpecification: b.hours.length > 0 ? b.hours.map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: DAY[h.weekday], opens: h.opens, closes: h.closes })) : undefined,
    specialOpeningHoursSpecification: special.length > 0 ? special : undefined, // whole days only; a pause within a day has no form here
  };
}

export function branchLd(dto: PublicSiteDto, b: PublicBranchDto, url: Url): Ld {
  const path = `/cabang/${b.slug}`;
  return { "@context": CONTEXT, "@graph": [
    { "@type": "MedicalClinic", "@id": `${url(path)}#cabang`, name: branchName(dto, b), url: url(path), parentOrganization: { "@id": clinicId(url) }, ...place(b) },
    crumbs(url, [["Beranda", "/"], ["Cabang", "/cabang"], [b.name, path]]),
  ] };
}

export function treatmentLd(dto: PublicSiteDto, t: PublicTreatmentDto, url: Url): Ld {
  const path = `/perawatan/${t.slug}`;
  const entry = { ...toTreatmentJsonLd(t, dto.brand, url(path)), "@context": undefined }; // the graph names it once; JSON leaves an undefined out
  return { "@context": CONTEXT, "@graph": [entry, crumbs(url, [["Beranda", "/"], ["Perawatan", "/perawatan"], [t.name, path]])] };
}

export function doctorLd(dto: PublicSiteDto, d: PublicDoctorDto, url: Url): Ld {
  const path = `/dokter/${d.slug}`;
  return { "@context": CONTEXT, "@graph": [
    {
      "@type": "Physician", name: d.name, url: url(path), ...(d.title ? { jobTitle: d.title } : {}), // no medicalSpecialty: the focus is free Indonesian text, schema.org takes only its own list
      worksFor: { "@type": "MedicalClinic", "@id": clinicId(url), name: dto.brand },
    },
    crumbs(url, [["Beranda", "/"], ["Dokter", "/dokter"], [d.name, path]]),
  ] };
}

/** Title and description of each page: {Perawatan} di {Klinik}, {Kota}. The city only when it is one. */
export function pageWords(dto: PublicSiteDto, city: string | null) {
  const at = city ? `${dto.brand}, ${city}` : dto.brand;
  return {
    home: { title: city ? `${dto.brand}, klinik kecantikan di ${city}` : `${dto.brand}, klinik kecantikan`, description: dto.oneLine ?? `Informasi perawatan, cabang, dan janji temu ${dto.brand}.` },
    treatments: { title: `Perawatan di ${at}`, description: `Daftar perawatan di ${dto.brand}: tujuan, durasi, dan siapa yang melakukannya.` },
    treatment: (t: PublicTreatmentDto, its: string | null) => ({ title: `${t.name} di ${its ? `${dto.brand}, ${its}` : dto.brand}`, description: `${t.name} di ${dto.brand}. ${t.purpose}`.slice(0, 155) }),
    doctors: { title: `Dokter di ${at}`, description: `Dokter yang praktik di ${dto.brand}, dengan jadwal dan nomor SIP.` },
    doctor: (d: PublicDoctorDto) => ({ title: `${d.name} di ${dto.brand}`, description: `Profil dan jadwal praktik ${d.name} di ${dto.brand}.` }),
    branches: { title: `Cabang ${at}`, description: `Alamat dan jam buka cabang ${dto.brand}.` },
    branch: (b: PublicBranchDto) => ({ title: `${b.name}, ${dto.brand}`, description: b.address ? `${b.name}: ${b.address}. Jam buka, peta, dan janji temu.` : `Jam buka dan janji temu ${b.name}.` }),
    legal: (kind: keyof typeof LEGAL_TITLE) => ({ title: `${LEGAL_TITLE[kind]}, ${dto.brand}`, description: `${LEGAL_TITLE[kind]} ${dto.brand}.` }),
  };
}
