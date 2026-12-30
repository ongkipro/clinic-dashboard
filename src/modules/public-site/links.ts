// Every address of a clinic's public site (CLINIC-SITE.md 1): the only place with the shape of an address. A clinic's host carries no slug (DOM-1).
// `at` maps an address to another one: the staff preview (/situs/pratinjau) leads each link back into itself.
import { LINK_CHANNELS } from "../crm/sources/labels";

export const PAGES = ["beranda", "perawatan", "cabang", "dokter"] as const;
export type Page = (typeof PAGES)[number];
export type LinkChannel = (typeof LINK_CHANNELS)[number];
export type LegalKind = "kebijakan-privasi" | "syarat-ketentuan" | "kebijakan-pembatalan";
export type BookingContext = { page: Page | null; treatment?: string | null; branch?: string | null; doctor?: string | null; without?: string | null };

export function channelOf(v: unknown): LinkChannel | null {
  const raw = typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : "";
  const p = raw.trim().toLowerCase();
  const stripped = p.startsWith("situs-") ? p.slice("situs-".length) : p;
  return (LINK_CHANNELS as readonly string[]).includes(stripped) ? (stripped as LinkChannel) : null;
}

export function keepChannel(channel: unknown): (path: string) => string {
  const ch = channelOf(channel);
  if (!ch) return (path) => path;
  return (path: string) => {
    const hashAt = path.indexOf("#");
    const withoutHash = hashAt === -1 ? path : path.slice(0, hashAt);
    const hash = hashAt === -1 ? "" : path.slice(hashAt);
    const qAt = withoutHash.indexOf("?");
    const base = qAt === -1 ? withoutHash : withoutHash.slice(0, qAt);
    const params = new URLSearchParams(qAt === -1 ? "" : withoutHash.slice(qAt + 1));
    params.set("sumber", ch);
    return `${base}?${params}${hash}`;
  };
}

// page null = a page outside PAGES (the policy pages): the generic "situs" source tag.
export function bookingHref(ctx: BookingContext): string {
  const p = new URLSearchParams();
  if (ctx.treatment) p.set("layanan", ctx.treatment);
  if (ctx.without) p.set("tanpa", ctx.without); // the treatment she was reading cannot be booked online: the booking page says so
  if (ctx.branch) p.set("cabang", ctx.branch);
  if (ctx.doctor) p.set("dokter", ctx.doctor);
  p.set("sumber", ctx.page ?? "situs");
  return `/booking?${p}`;
}

export type SiteLinks = ReturnType<typeof siteLinks>;
export function siteLinks(at: (path: string) => string = (path) => path, media: (ref: string) => string = (ref) => ref) {
  return {
    home: at("/"),
    treatments: at("/perawatan"),
    category: (id: string) => at(`/perawatan?kategori=${encodeURIComponent(id)}`),
    treatment: (slug: string) => at(`/perawatan/${slug}`),
    doctors: at("/dokter"),
    doctor: (slug: string) => at(`/dokter/${slug}`),
    branches: at("/cabang"),
    branch: (slug: string) => at(`/cabang/${slug}`),
    booking: (ctx: BookingContext) => at(bookingHref(ctx)),
    legal: (kind: LegalKind) => at(`/${kind}`),
    media,
  };
}

export function normalizeSourceHint(page: string | null | undefined): string {
  const p = (page ?? "").trim().toLowerCase();
  const stripped = p.startsWith("situs-") ? p.slice("situs-".length) : p;
  return ([...PAGES, ...LINK_CHANNELS] as readonly string[]).includes(stripped) ? `situs-${stripped}` : "situs";
}

export function waNumber(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/[\s().-]/g, "");
  const m = /^(?:\+?62|0)(8\d{7,12})$/.exec(d);
  return m ? `62${m[1]}` : null;
}

// UI-6: a time zone is shown as WIB / WITA / WIT, never as its IANA id; times as "13.15" (house format).
const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
export const zoneLabel = (tz: string) => ZONE[tz] ?? tz;
export const clockLabel = (hhmm: string) => hhmm.replace(":", ".");

export type WaLink = { href: string; label: string } | null;

// Finding #3: neutral wording + coarse page ref ONLY (never leaks treatment/medical specifics or PII).
export function whatsappLink(
  raw: string | null | undefined,
  ctx: { brand: string; page: Page | null; deposit?: boolean; book?: boolean; branch?: string | null; askBranch?: boolean },
): WaLink {
  const n = waNumber(raw);
  if (!n) return null;
  const cleanBrand = ctx.brand.trim() || "Klinik";
  if (ctx.book) {
    const cleanBranch = ctx.askBranch ? "" : (ctx.branch ?? "").trim();
    const at = cleanBranch && cleanBranch.toLowerCase() !== cleanBrand.toLowerCase() ? ` di ${cleanBranch}` : "";
    const lines = [
      `Halo ${cleanBrand}, saya ingin membuat janji${at}.`,
      ...(ctx.askBranch ? ["Cabang:"] : []),
      "Nama:",
      "Nomor HP:",
      "Hari dan jam yang saya inginkan:",
      `(ref: ${normalizeSourceHint(ctx.page)})`,
    ];
    return { href: `https://wa.me/${n}?text=${encodeURIComponent(lines.join("\n"))}`, label: "Buat Janji lewat WhatsApp" };
  }
  const topic = ctx.deposit ? "cara membayar DP" : "jadwal kunjungan";
  const text = `Halo ${cleanBrand}, saya ingin menanyakan ${topic} (ref: ${normalizeSourceHint(ctx.page)})`;
  return { href: `https://wa.me/${n}?text=${encodeURIComponent(text)}`, label: ctx.deposit ? "Tanya Cara Bayar DP lewat WhatsApp" : "Tanya lewat WhatsApp" };
}
