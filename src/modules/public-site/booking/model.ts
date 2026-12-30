// Booking publik (UX-24, PR-67, PR-6; T-126) — pure model, zero internal UUIDs.
// Closes Findings #1, #3, #4 of t124/WAVE2-PLAN-T124-T126-T127-REVISED-20261124.md §2:
// 1. Opaque public slugs ONLY (treatmentSlug, branchSlug, doctorSlug — never raw staff/branch/item UUIDs).
// 2. prefill() drops unknown/unpublished/other-tenant/mismatched parameters silently (cannot probe existence).
// 3. sourceTag() emits canonical `situs-<page>`, `situs-<channel>` (LINK_CHANNELS: a closed list for links the clinic shares, 0377) or `situs` matching appointments_source_check (`^[a-z0-9][a-z0-9_-]{0,39}$`).
// 4. whatsappLink() emits neutral wording + coarse ref ONLY (omits treatment/medical specifics & PII).
// 5. publicState() returns one frozen NEUTRAL object for every closed/unpublished/unknown tenant.

import type { LINK_CHANNELS } from "../../crm/sources/labels";
import { formatPhone } from "../../../lib/phone";
import { PRODUCT } from "../../../lib/product";
import { normalizeSourceHint, zoneLabel } from "../links";

// Addresses and the words shared with the pages of the site live in the module.
export { bookingHref, clockLabel, normalizeSourceHint, PAGES, type Page, type WaLink, waNumber, whatsappLink, zoneLabel } from "../links";

export type PublishedBookingCatalog = {
  treatments: { slug: string; name: string; durationMin: number | null; dpRequired: boolean; dpAmount: number | null; dpNewOnly?: boolean; branchSlugs: string[];
    // VW-10 (0488): the published price per branch, empty when the clinic does not show prices; the published doctors who do this treatment, and where.
    prices?: { branchSlug: string; amount: number }[]; priceNote?: string | null; doctors?: { slug: string; branchSlugs: string[] }[] }[];
  // dpBooking / dpCutoffHours: the branch's SET-10 rule (DP booking on/off, change cutoff), G-33. dpTerms: the text of the DP terms that would be stored
  // with a booking made now, with {jumlah} for the amount (deposit_terms_text, 0277).
  branches: { slug: string; name: string; timezone: string; whatsapp: string | null; dpBooking: boolean; dpCutoffHours: number; dpTerms?: string | null }[];
  doctors: { slug: string; name: string; branchSlugs: string[] }[];
};

export type Query = Record<string, string | string[] | undefined>;
export type Prefill = {
  treatmentSlug: string | null;
  branchSlug: string | null;
  doctorSlug: string | null;
  source: string;
};

const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v.trim() : Array.isArray(v) ? (v[0] ?? "").trim() : "";

const SLUG_TOKEN = /^[a-z0-9][a-z0-9-]{0,79}$/;
const findBySlug = <T extends { slug: string }>(list: T[], raw: string): T | undefined => {
  const s = raw.toLowerCase();
  return SLUG_TOKEN.test(s) ? list.find((x) => x.slug === s) : undefined;
};

export const sourceTag = normalizeSourceHint;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
// HYG-AUDIT-22/48: a refusal returns to its step with the patient's choices (treatment, branch, doctor, date, slot, source) so the
// page can render that step again; only opaque slugs, the date and the slot time travel, never the name, phone, birth date or sex.
// The page re-checks every value against the published catalog (prefill), so a forged value only falls back to an earlier step.
export function bookingChoices(form: FormData | null, keys: readonly string[] = ["layanan", "cabang", "dokter", "tanggal", "mulai"]): string {
  const p = new URLSearchParams();
  const val = (k: string) => String(form?.get(k) ?? "").trim();
  const put = (k: string, v: string, re: RegExp) => {
    if (keys.includes(k) && re.test(v)) p.set(k, v);
  };
  put("layanan", val("layanan").toLowerCase(), SLUG_TOKEN);
  put("cabang", val("cabang").toLowerCase(), SLUG_TOKEN);
  put("dokter", val("dokter").toLowerCase(), SLUG_TOKEN);
  put("tanggal", val("tanggal"), DATE_RE);
  put("mulai", val("mulai"), ISO_TS_RE);
  p.set("sumber", normalizeSourceHint(val("sumber")));
  return p.toString();
}

// The personal fields of step 3, given back after a refusal (A4 F17), and the choice they belong to.
export const TYPED_FIELDS = ["nama", "hp", "lahir_hari", "lahir_bulan", "lahir_tahun", "jenis_kelamin", "promo"] as const;
export type Typed = Record<(typeof TYPED_FIELDS)[number], string>;
// The fields of step 3 the server may refuse, in the order of the form: "galat" names them ("hp" or "nama-hp"), each has its own sentence.
export const WRONG_FIELDS = ["nama", "hp", "lahir", "jenis_kelamin"] as const;
export type WrongField = (typeof WRONG_FIELDS)[number];
export const WRONG_TEXT: Record<WrongField, string> = {
  nama: "Tulis nama lengkap, 2 sampai 120 huruf.",
  hp: "Nomor ini belum benar. Contoh: 081234567890.",
  lahir: "Tanggal lahir belum benar. Periksa tanggal, bulan, dan tahunnya.",
  jenis_kelamin: "Pilih jenis kelamin.",
};
export const wrongFields = (code: string): WrongField[] => {
  const said = code.split("-");
  return said.every((x) => (WRONG_FIELDS as readonly string[]).includes(x)) ? WRONG_FIELDS.filter((x) => said.includes(x)) : [];
};
export const typedKey = (q: { get(k: string): string | null }) => ["layanan", "cabang", "mulai"].map((k) => q.get(k) ?? "").join("|");

/** The branches where this doctor can be chosen for this treatment (null: the page has not read who does it, so every branch of the doctor counts). */
export const doctorBranches = (pub: PublishedBookingCatalog, doctorSlug: string | null, treatmentSlug: string | null): string[] => {
  const d = pub.doctors.find((x) => x.slug === doctorSlug);
  if (!d) return [];
  const does = pub.treatments.find((x) => x.slug === treatmentSlug)?.doctors;
  return does ? (does.find((x) => x.slug === d.slug)?.branchSlugs ?? []) : d.branchSlugs;
};
/** "Rp350.000", "Mulai Rp350.000" when the branches differ, or null: then the page says nothing about a price. */
export function priceText(t: PublishedBookingCatalog["treatments"][number], branchSlug?: string | null): string | null {
  const all = (t.prices ?? []).filter((x) => !branchSlug || x.branchSlug === branchSlug).map((x) => x.amount);
  if (all.length === 0) return null;
  const low = Math.min(...all);
  return `${low < Math.max(...all) ? "Mulai " : ""}${idr.format(low).replace(/\s/g, "")}`;
}

export function prefill(q: Query, pub: PublishedBookingCatalog): Prefill {
  const t = findBySlug(pub.treatments, one(q.layanan) || one(q.perawatan));
  let b = findBySlug(pub.branches, one(q.cabang));
  const d = findBySlug(pub.doctors, one(q.dokter));
  if (t && b && !t.branchSlugs.includes(b.slug)) b = undefined;
  const at = d ? doctorBranches(pub, d.slug, t?.slug ?? null) : [];
  const doctor = d && at.length > 0 && (!b || at.includes(b.slug)) ? d : undefined;
  return {
    treatmentSlug: t?.slug ?? null,
    branchSlug: b?.slug ?? null,
    doctorSlug: doctor?.slug ?? null,
    source: normalizeSourceHint(one(q.sumber)),
  };
}

// A link to a step of this page with the choices so far.
export function stepHref(base: string, p: Prefill, to: { step: Step; date?: string | null; slot?: string | null }): string {
  const q = new URLSearchParams({ langkah: String(to.step) });
  if (p.treatmentSlug) q.set("layanan", p.treatmentSlug);
  if (p.branchSlug) q.set("cabang", p.branchSlug);
  if (p.doctorSlug) q.set("dokter", p.doctorSlug);
  if (to.date) q.set("tanggal", to.date);
  if (to.slot) q.set("mulai", to.slot);
  q.set("sumber", p.source);
  return `${base}?${q}`;
}

// The link the clinic puts in its Instagram profile, an ad, and so on; the channel becomes the source of a new patient.
// `origin`: the clinic's main address (modules/public-site/hosts mainOrigin).
export const channelLink = (origin: string, channel: (typeof LINK_CHANNELS)[number]) => `${origin}/booking?sumber=${channel}`;

// Dates as people read them. A native date field shows the order of the visitor's own device, so the page says the date in words too.
export const todayIn = (timeZone = "Asia/Jakarta", now = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
export const todayJakarta = (): string => todayIn("Asia/Jakarta");
const utcDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const isDate = (iso: string): boolean =>
  DATE_RE.test(iso) && !Number.isNaN(utcDay(iso).getTime()) && utcDay(iso).toISOString().slice(0, 10) === iso;
// Date.parse rolls 30 February and 24:00 over to the next day; the database refuses them.
export const isSlot = (iso: string): boolean => ISO_TS_RE.test(iso) && Date.parse(iso) > 0 && new Date(iso).toISOString().slice(0, 19) === iso.slice(0, 19);
export const addDays = (iso: string, n: number): string => new Date(utcDay(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = { weekday: "long", day: "numeric", month: "long", year: "numeric" } as const;
const longDay = new Intl.DateTimeFormat("id-ID", { ...DAY, timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const dayLabel = (iso: string): string => longDay.format(utcDay(iso)); // "Jumat, 25 Desember 2026"
export const shortDayLabel = (iso: string): string => shortDay.format(utcDay(iso)); // "Jum, 25 Des"
// A booked or chosen time in its branch's zone: "Jumat, 25 Desember 2026" and "13.15 WIB".
export function visitTime(startsAt: string, timezone: string): { day: string; time: string } {
  const at = new Date(startsAt);
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: timezone }).format(at);
  return { day: new Intl.DateTimeFormat("id-ID", { ...DAY, timeZone: timezone }).format(at), time: `${clock} ${zoneLabel(timezone)}` };
}

export const DAY_PARTS = ["Pagi", "Siang", "Sore", "Malam"] as const;
export function dayPart(localTime: string): (typeof DAY_PARTS)[number] {
  const h = Number(localTime.slice(0, 2));
  return h < 11 ? "Pagi" : h < 15 ? "Siang" : h < 18 ? "Sore" : "Malam";
}

export const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"] as const;
// The date of birth arrives as three fields; null when it is no real day, before 1900 (the table's own limit) or after today.
export function birthDate(day: string, month: string, year: string, today: string): string | null {
  if (!/^\d{1,2}$/.test(day) || !/^\d{1,2}$/.test(month) || !/^\d{4}$/.test(year)) return null;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isDate(iso) && iso >= "1900-01-01" && iso <= today ? iso : null;
}

export type TenantState = "provisioning" | "onboarding" | "live" | "suspended" | "exit" | "closed";
export type TenantPublic = { state: TenantState; sitePublished: boolean; brand: string; whatsapp: string | null } | null;

export const NEUTRAL = Object.freeze({
  kind: "unavailable" as const,
  title: "Halaman tidak ditemukan", // title and body: one wording with the not-found page of this host (lib/not-found-page.ts, "booking")
  body: "Halaman ini tidak ada atau sedang tidak dibuka. Periksa lagi tautannya, atau hubungi klinik Anda langsung.",
});

export type PublicState = { kind: "open"; brand: string; whatsapp: string | null } | typeof NEUTRAL;
export function publicState(t: TenantPublic): PublicState {
  return t && t.state === "live" && t.sitePublished ? { kind: "open", brand: t.brand, whatsapp: t.whatsapp } : NEUTRAL;
}

/** The clinic's number as a telephone link, for a clinic whose number is no WhatsApp number (whatsappLink gives null then). */
export function phoneLink(raw: string | null | undefined): { href: string; label: string } | null {
  const d = (raw ?? "").replace(/[^+\d]/g, "");
  return /^\+?\d{6,15}$/.test(d) ? { href: `tel:${d}`, label: `Telepon ${formatPhone(d)}` } : null;
}

export const STEPS = ["Layanan", "Cabang & Waktu", "Data Diri", "Kode OTP"] as const;
export type Step = 1 | 2 | 3 | 4;
export const firstStep = (p: Prefill): Step => (p.treatmentSlug ? 2 : 1);

// `to`: the masked number the code went to (step 4). Exception to DEC-138 (8): WhatsApp shows PRODUCT as the sender.
export function otpSender(brand: string, to?: string | null): string {
  return `Kode dikirim lewat WhatsApp${to ? ` ke ${to}` : ""} dari ${PRODUCT}, sistem yang dipakai ${brand}.`;
}

const idr = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
// G-33 / PR-22, P08: the DP terms exactly as they are stored with the booking (the database writes the text), and who pays. The same sentence for every
// visitor: whether a number belongs to a patient is never shown before the code.
export function dpNote(
  dp: number | null | undefined,
  rule: { dpBooking: boolean; dpTerms?: string | null } | null | undefined,
  newOnly = false,
): string | null {
  if (!dp || !Number.isSafeInteger(dp) || dp <= 0 || !rule?.dpBooking || !rule.dpTerms) return null;
  const amount = idr.format(dp).replace(/\s/g, "");
  return `${newOnly ? `Pasien baru: DP ${amount}. Pasien lama tidak perlu DP. ` : ""}${rule.dpTerms.replace("Rp{jumlah}", amount)}`;
}
export const rupiahText = (n: number | null | undefined) => (n && Number.isSafeInteger(n) ? idr.format(n).replace(/\s/g, "") : null);
/** The exact end of a hold: "Selasa, 5 Jan 2027, 14.00 WIB". Only from the signed confirmation; anything else shows nothing. */
export function payBy(iso: string | undefined, tz: string): string | null {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const f = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
  return `${f.format(d).replace(" pukul ", ", ")} ${{ "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" }[tz] ?? "WIB"}`;
}
