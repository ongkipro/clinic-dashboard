// The page models of the public clinic site (CLINIC-SITE.md 1): the published copy, the live overlay and the look, turned into plain data that a design
// draws (src/site-designs/_contract.ts). Pure: no database, cookie, header or tenant. null = this page does not exist (404).
import type { BranchView, DoctorView, PageModel, Picture, SectionId, SiteInfo, TreatmentView } from "../../site-designs/_contract";
import { CATEGORY_LABEL } from "../catalog/service/labels";
import type { PublicDoctorDto } from "./doctors";
import { type BookingContext, clockLabel, type LegalKind, type Page, type SiteLinks, whatsappLink, zoneLabel } from "./links";
import type { SiteLook } from "./look";
import type { PublicBranchDto, PublicSiteDto, PublicTreatmentDto } from "./snapshot";

export type SiteInput = {
  dto: PublicSiteDto;
  look: SiteLook;
  licences: Record<string, string>; // by branch slug; empty while the clinic does not show them
  doctors: PublicDoctorDto[]; // read live (consent); [] when the clinic hides its doctors
  links: SiteLinks;
  now: Date;
};
export type PageAsk =
  | { page: "home" | "doctors" | "branches" }
  | { page: "treatments"; category?: string | null }
  | { page: "treatment" | "doctor" | "branch"; slug: string };

const WEEK = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;
const names = new Intl.ListFormat("id", { type: "conjunction" });
// A closure date (YYYY-MM-DD, a calendar day at the branch); formatted in UTC so the day never shifts.
const longDay = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const GROUP_FROM = 9; // from here on the list is grouped by category
export const PRICE_NOTE = "Harga dijelaskan saat konsultasi.";
export const LEGAL_TITLE: Record<LegalKind, string> = { "kebijakan-privasi": "Kebijakan Privasi", "syarat-ketentuan": "Syarat & Ketentuan", "kebijakan-pembatalan": "Kebijakan Pembatalan" };

/** "Praktik di Cabang BSD dan Cabang Senopati" (a branch name already says that it is a branch). Doctors are read live, branches from the published
    copy: a branch opened since then is left out, never shown by its code. */
export function practiceAt(site: PublicSiteDto, branchSlugs: string[]): string | null {
  const known = site.branches.filter((b) => branchSlugs.includes(b.slug)).map((b) => b.name);
  return known.length > 0 ? `Praktik di ${names.format(known)}` : null;
}

/** The city only when all these branches share one. The snapshot falls back to the branch name when the address has no city part (0136), which is none. */
export function sharedCity(branches: readonly PublicBranchDto[]): string | null {
  const cities = new Set(branches.map((b) => (b.city && b.city !== b.name ? b.city : null)));
  return cities.size === 1 ? [...cities][0] : null;
}

// dr. Maya Paramitha, Sp.D.V.E. -> MP
export function initialsOf(name: string): string {
  const words = name.split(",")[0].split(/\s+/).filter((w) => w && !/^(?:prof|drg?|dra|hj?|ns|apt|bdn)\.?$/i.test(w));
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
}

const span = (r: { opens: string; closes: string }) => `${clockLabel(r.opens)} sampai ${clockLabel(r.closes)}`;

/** Today at the branch, in its own time zone: its hours or its closure. Never "open now", which would need a clock in the browser. */
export function openToday(b: PublicBranchDto, now: Date): string | null {
  const zoned = new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(now);
  const closed = b.closures.filter((c) => c.date === zoned);
  if (closed.some((c) => !c.opens || !c.closes)) return "Hari ini tutup";
  if (b.hours.length === 0) return null;
  const today = b.hours.filter((h) => h.weekday === new Date(`${zoned}T00:00:00Z`).getUTCDay());
  if (today.length === 0) return "Hari ini tutup";
  const pause = closed.map((c) => span({ opens: c.opens!, closes: c.closes! }));
  return `Buka hari ini ${names.format(today.map(span))}${pause.length > 0 ? `, tutup sementara ${names.format(pause)}` : ""}`;
}

const LIST = { perawatan: "treatments", dokter: "doctors", cabang: "branches" } as const;
const ITEM = { perawatan: "treatment", dokter: "doctor", cabang: "branch" } as const;
/** The page behind the parts of a path, for the two previews. "ours": booking and the policies, which no design draws. */
export function askOf(path: string[], category?: unknown): PageAsk | "ours" | null {
  const [section, slug, ...rest] = path;
  if (section === undefined) return { page: "home" };
  if (rest.length > 0) return null;
  if (!Object.hasOwn(LIST, section)) return slug === undefined && (section === "booking" || Object.hasOwn(LEGAL_TITLE, section)) ? "ours" : null;
  const key = section as keyof typeof LIST;
  if (slug !== undefined) return { page: ITEM[key], slug };
  return key === "perawatan" ? { page: "treatments", category: typeof category === "string" ? category : null } : { page: LIST[key] };
}

export function buildPage(i: SiteInput, ask: PageAsk): PageModel | null {
  const { dto, look, links, now } = i;
  const from: Page = ask.page === "home" ? "beranda" : ask.page === "treatments" || ask.page === "treatment" ? "perawatan" : ask.page === "doctors" || ask.page === "doctor" ? "dokter" : "cabang";
  const wa = (number: string | null | undefined) => whatsappLink(number, { brand: dto.brand, page: from });
  const anyNumber = dto.branches.find((b) => b.whatsapp)?.whatsapp;
  const picture = (ref: string | null, alt: string, caption?: string | null): Picture | null => (ref ? { src: links.media(ref), alt, caption: caption ?? null } : null);

  const branch = (b: PublicBranchDto): BranchView => {
    const day = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: b.timezone }).format(now)}T00:00:00Z`).getUTCDay();
    return {
      slug: b.slug, name: b.name, href: links.branch(b.slug), address: b.address, map: b.mapUrl,
      whatsapp: wa(b.whatsapp), book: links.booking({ page: from, branch: b.slug }), zone: zoneLabel(b.timezone), today: openToday(b, now),
      week: b.hours.length === 0 ? [] : [1, 2, 3, 4, 5, 6, 0].map((d) => ({
        day: WEEK[d], today: d === day,
        hours: b.hours.filter((h) => h.weekday === d).map(span).join(", ") || "Tutup",
      })),
      changes: b.closures.map((c) => ({
        day: longDay.format(new Date(`${c.date}T00:00:00Z`)),
        text: c.opens && c.closes ? `Tutup sementara ${span({ opens: c.opens, closes: c.closes })} ${zoneLabel(b.timezone)}` : "Tutup sepanjang hari",
      })),
      licence: i.licences[b.slug] ?? null,
    };
  };
  const treatment = (t: PublicTreatmentDto): TreatmentView => ({
    slug: t.slug, name: t.name, href: links.treatment(t.slug), purpose: t.purpose, category: t.category && (CATEGORY_LABEL[t.category] ?? t.category),
    duration: t.duration, price: t.tariff.text, priced: t.tariff.kind === "amount", photo: picture(t.heroPhoto, t.heroAlt ?? "", t.caption),
  });
  const doctor = (d: PublicDoctorDto): DoctorView => ({
    slug: d.slug, name: d.name, href: links.doctor(d.slug), title: d.title, photo: picture(d.photoUrl, `Foto ${d.name}`), initials: initialsOf(d.name),
    practice: practiceAt(dto, d.branchSlugs), focus: d.focusAreas, schedule: d.scheduleSummary, sip: d.sipNumbers.map((s) => ({ branch: s.branchName, number: s.sip })),
    book: links.booking({ page: "dokter", doctor: d.slug, branch: d.branchSlugs.length === 1 ? d.branchSlugs[0] : null }),
  });
  const frame = (o: Pick<BookingContext, "treatment" | "branch" | "doctor" | "without"> & { number?: string | null } = {}): SiteInfo =>
    siteInfo(i, from, links.booking({ page: from, treatment: o.treatment, branch: o.branch, doctor: o.doctor, without: o.without }), wa(o.number ?? anyNumber), dto.branches.map(branch));
  const doctors = dto.sections.doctors ? i.doctors : [];
  const noPrice = (list: readonly PublicTreatmentDto[]) => (list.length > 0 && list.every((t) => t.tariff.kind !== "amount") ? PRICE_NOTE : null);

  switch (ask.page) {
    case "home": {
      const has: Record<SectionId, boolean> = { perawatan: dto.sections.treatments, dokter: doctors.length > 0, cabang: dto.sections.branches, cara: look.steps };
      const cover = look.cover === "foto" ? picture(dto.heroPhoto, `Suasana ${dto.brand}`) : null;
      return {
        page: "home", site: frame(), sections: look.order.filter((s) => has[s]),
        cover: cover && look.heroSmall ? { ...cover, srcSet: `${links.media(look.heroSmall)} 960w, ${cover.src} 2048w` } : cover,
        treatments: dto.treatments.slice(0, 6).map(treatment), treatmentCount: dto.treatments.length, treatmentsHref: dto.sections.treatments ? links.treatments : null,
        priceNote: noPrice(dto.treatments), doctors: doctors.slice(0, 4).map(doctor), doctorCount: doctors.length, doctorsHref: links.doctors,
        branches: dto.sections.branches ? dto.branches.map(branch) : [], branchesHref: links.branches,
        steps: [
          { title: "Pilih layanan dan waktu", text: dto.branches.length > 1 ? "Pilih perawatan, cabang, lalu jam yang masih kosong." : "Pilih perawatan, lalu jam yang masih kosong." },
          { title: "Isi data diri", text: "Nama, nomor WhatsApp, dan tanggal lahir." },
          { title: "Masukkan kode", text: "Kami mengirim kode ke nomor WhatsApp Anda untuk memastikan janji ini milik Anda." },
        ],
      };
    }
    case "treatments": {
      if (!dto.sections.treatments) return null;
      // 19 §4 "filter kategori": plain links (?kategori=). Only categories that occur; an unknown value shows all.
      const label = (c: string) => CATEGORY_LABEL[c] ?? c;
      const categories = [...new Set(dto.treatments.map((t) => t.category).filter((c): c is string => c !== null))].sort((a, b) => label(a).localeCompare(label(b), "id"));
      const chosen = ask.category && categories.includes(ask.category) ? ask.category : null;
      const shown = dto.treatments.filter((t) => chosen === null || t.category === chosen);
      const other = shown.filter((t) => t.category === null).map(treatment);
      const grouped = chosen === null && shown.length >= GROUP_FROM && categories.length > 1 && shown.length >= 2 * categories.length;
      return {
        page: "treatments", site: frame(), priceNote: noPrice(shown),
        intro: `Perawatan yang tersedia di ${dto.brand}. Dokter memeriksa dulu apakah perawatannya cocok untuk Anda.`,
        categories: categories.length < 2 ? [] : [{ label: "Semua", href: links.treatments, current: chosen === null }, ...categories.map((c) => ({ label: label(c), href: links.category(c), current: c === chosen }))],
        groups: grouped
          ? [...categories.map((c) => ({ label: label(c), items: shown.filter((t) => t.category === c).map(treatment) })), ...(other.length > 0 ? [{ label: "Lainnya", items: other }] : [])]
          : shown.length > 0 ? [{ label: null, items: shown.map(treatment) }] : [],
      };
    }
    case "treatment": {
      const t = dto.sections.treatments ? dto.treatments.find((x) => x.slug === ask.slug) : undefined;
      if (!t) return null;
      const only = t.branchSlugs.length === 1 ? t.branchSlugs[0] : null;
      const priced = t.branchTariffs.some((x) => x.tariff.kind === "amount");
      const number = dto.branches.find((b) => t.branchSlugs.includes(b.slug) && b.whatsapp)?.whatsapp;
      const facts: [string, string | null][] = [["Dilakukan oleh", t.performedBy], ["Estimasi durasi", t.duration], ["Masa pemulihan", t.downtime], ["Rangkaian sesi", t.sessions]];
      return {
        page: "treatment", back: { href: links.treatments, label: "Perawatan" }, treatment: treatment(t),
        // PR-67: booking is offered on every page; a treatment that is not bookable online opens the booking without it, and the booking page says so.
        site: frame({ treatment: t.bookable ? t.slug : null, without: t.bookable ? null : t.slug, branch: only, number }),
        facts: facts.filter((f): f is [string, string] => Boolean(f[1])).map(([label, value]) => ({ label, value })),
        caution: t.contraindications, priceDetail: t.tariff.kind === "amount" ? t.tariff.note : null, result: "Hasil setiap orang berbeda.",
        book: t.bookable ? links.booking({ page: "perawatan", treatment: t.slug, branch: only }) : null,
        branches: t.branchTariffs.flatMap((x) => {
          const b = dto.branches.find((y) => y.slug === x.branchSlug);
          return b ? [{ slug: b.slug, name: b.name, href: links.branch(b.slug), price: priced ? x.tariff.text : null,
            book: t.bookable && t.branchTariffs.length > 1 ? links.booking({ page: "perawatan", treatment: t.slug, branch: b.slug }) : null }] : [];
        }),
        doctors: doctors.filter((d) => d.branchSlugs.some((b) => t.branchSlugs.includes(b))).map(doctor),
      };
    }
    case "doctors":
      if (!dto.sections.doctors) return null;
      return { page: "doctors", site: frame(), intro: "Dokter yang praktik di klinik kami. Pilih dokter untuk melihat jadwal praktiknya.", doctors: doctors.map(doctor) };
    case "doctor": {
      const d = doctors.find((x) => x.slug === ask.slug);
      if (!d) return null;
      const number = dto.branches.find((b) => d.branchSlugs.includes(b.slug) && b.whatsapp)?.whatsapp;
      return { page: "doctor", site: frame({ doctor: d.slug, branch: d.branchSlugs.length === 1 ? d.branchSlugs[0] : null, number }), back: { href: links.doctors, label: "Dokter" }, doctor: doctor(d) };
    }
    case "branches":
      if (!dto.sections.branches) return null;
      return { page: "branches", site: frame(), intro: dto.branches.length === 1 ? `Alamat dan jam buka ${dto.brand}.` : `Pilih cabang ${dto.brand} untuk melihat alamat, jam buka, dan perubahan jadwalnya.`, branches: dto.branches.map(branch) };
    case "branch": {
      const b = dto.sections.branches ? dto.branches.find((x) => x.slug === ask.slug) : undefined;
      if (!b) return null;
      const here = dto.treatments.filter((t) => t.branchSlugs.includes(b.slug)).map((t) => ({ t, tariff: t.branchTariffs.find((x) => x.branchSlug === b.slug)?.tariff ?? t.tariff }));
      const priced = here.some((x) => x.tariff.kind === "amount");
      return {
        page: "branch", site: frame({ branch: b.slug, number: b.whatsapp }), back: { href: links.branches, label: "Cabang" }, branch: branch(b),
        treatments: here.map(({ t, tariff }) => ({ slug: t.slug, name: t.name, href: links.treatment(t.slug), price: priced ? tariff.text : null })),
        priceNote: here.length > 0 && !priced ? PRICE_NOTE : null, doctors: doctors.filter((d) => d.branchSlugs.includes(b.slug)).map(doctor),
      };
    }
  }
}

/** The frame of the pages a design never draws: booking (no Buat Janji of its own, no menu) and the policies. */
export function fixedSiteInfo(i: SiteInput, kind: "booking" | "legal"): SiteInfo {
  const wa = whatsappLink(i.dto.branches.find((b) => b.whatsapp)?.whatsapp, { brand: i.dto.brand, page: null });
  const site = siteInfo(i, null, kind === "booking" ? null : i.links.booking({ page: null }), kind === "booking" ? null : wa, []);
  return kind === "booking" ? { ...site, menu: [] } : site;
}

function siteInfo({ dto, look, links }: SiteInput, current: Page | null, book: string | null, whatsapp: SiteInfo["whatsapp"], branches: BranchView[]): SiteInfo {
  const menu = [
    { id: "beranda", label: "Beranda", href: links.home, show: true },
    { id: "perawatan", label: "Perawatan", href: links.treatments, show: dto.sections.treatments },
    { id: "cabang", label: "Cabang", href: links.branches, show: dto.sections.branches },
    { id: "dokter", label: "Dokter", href: links.doctors, show: dto.sections.doctors },
  ];
  return {
    brand: dto.brand, line: dto.oneLine, city: sharedCity(dto.branches), logo: dto.logo ? links.media(dto.logo) : null, mood: look.mood, home: links.home,
    menu: menu.filter((m) => m.show).map(({ id, label, href }) => ({ label, href, current: id === current })),
    legal: (Object.keys(LEGAL_TITLE) as LegalKind[]).map((k) => ({ href: links.legal(k), label: LEGAL_TITLE[k] })),
    branches: dto.sections.branches ? branches : [], book, whatsapp,
  };
}
