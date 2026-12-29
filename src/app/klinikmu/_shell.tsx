// KlinikMu site chrome (HYG-AUDIT-93, DEC-219; DESIGN.md UI-16 tokens, light only, system font). Plain <a> links: no client
// navigation, no prefetch. One prominent tinted action per view: the header's Ajukan Demo is the soft variant. Where the header has no room
// (measured in its own em, so 200 % text counts) the other links move into Menu, a native disclosure.
// Maker: KlinikMu is developed by TEMAN; the contracting party, NIB and contact come from Profil Vendor and stay hidden while they are placeholders.
import { logFailure } from "../../lib/log";
import { Menu, X } from "lucide-react";
import type { ReactNode } from "react";
import appSvg from "../../lib/icons/app.svg";
import { formatPhone } from "../../lib/phone";
import { appPool } from "../../modules/org/context/store";
import { vendorIdentity } from "../../modules/vendor/profile/profile";
import type { VendorProfileField } from "../../modules/vendor/schema";
import { AREAS } from "./_areas";
import { MenuBox } from "./_menu";
import { LINKS, MAKER, MEASURE, type SitePath, signInUrl } from "./_site";

export type SiteIdentity = { legalName?: string; nib?: string; email?: string; phone?: string };

// Footer and JSON-LD contact fields from Profil Vendor through vendor_identity() (clinic_app, 0017): a placeholder or
// blank field renders nothing (no PSE number, NPWP or address at all). The site still renders if the database is down.
// One read per ten seconds per process (the promise is shared, so a burst at expiry still reads once): anonymous site traffic
// never queues staff requests on the shared pool, and a Profil Vendor change shows within ten seconds.
let memo: { at: number; value: Promise<SiteIdentity> } | undefined;
export function siteIdentity(): Promise<SiteIdentity> {
  if (!memo || Date.now() - memo.at > 10_000) memo = { at: Date.now(), value: readIdentity() };
  return memo.value;
}

async function readIdentity(): Promise<SiteIdentity> {
  try {
    const client = await (await appPool()).connect();
    try {
      const v = await vendorIdentity(client);
      const real = (f: VendorProfileField) => (v.placeholders.includes(f) || !v[f]?.trim() ? undefined : v[f].trim());
      return { legalName: real("legal_name"), nib: real("nib"), email: real("support_email"), phone: real("support_phone") };
    } finally {
      client.release();
    }
  } catch (e) {
    logFailure("site: vendor identity unavailable; the footer renders without it", e);
    return {};
  }
}

const LINK = "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center underline-offset-4 hover:underline [overflow-wrap:anywhere]";
const FOOT_HEAD = "m-0 font-semibold text-[var(--label)]";

const TOP: { label: string; href: SitePath }[] = [
  { label: "Fitur", href: LINKS.fitur },
  { label: "Untuk Siapa", href: LINKS.siapa },
  { label: "Keamanan", href: LINKS.keamanan },
  { label: "Biaya", href: LINKS.biaya },
  { label: "Cara Mulai", href: LINKS.mulai },
  { label: "Tanya Jawab", href: LINKS.tanya },
];
const MORE: { label: string; href: SitePath }[] = [
  { label: "Situs Klinik", href: LINKS.situs },
  { label: "Tentang", href: LINKS.tentang },
  { label: "Kontak", href: LINKS.kontak },
];

// No box around the logo (owner, 29 December 2026): the keyboard sees a thick line under the name instead.
const LOGO_FOCUS = "decoration-[var(--tint)] decoration-[3px] underline-offset-[6px] group-focus-visible/logo:underline";

/** The same drawing as the icon of the browser tab and of the app. */
function BrandMark() {
  return <img src={appSvg.src} width={32} height={32} alt="" className="block size-8 shrink-0" />;
}

export function SiteShell({ active, identity, wide = false, children }: { active: SitePath; identity: SiteIdentity; wide?: boolean; children: ReactNode }) {
  const masuk = signInUrl();
  // The current page carries a line under its name; the pages below Fitur mark Fitur in the row, where they have no place of their own.
  const item = (label: string, href: string, inMenu = false) => {
    const current = href === active;
    const inside = href === LINKS.fitur && (active.startsWith("/fitur/") || (active === LINKS.situs && !inMenu));
    return (
      <a
        key={label}
        href={href}
        aria-current={current ? "page" : inside ? "true" : undefined}
        className={`inline-flex min-h-11 items-center rounded-[var(--radius-field)] px-3 text-[1rem] hover:bg-[var(--surface-2)] active:bg-[var(--pressed)] ${
          current || inside ? "font-semibold text-[var(--label)] underline decoration-[var(--tint)] decoration-2 underline-offset-8" : "font-medium text-[var(--label-2)] no-underline"
        }`}
      >
        {label}
      </a>
    );
  };
  const phoneHref = identity.phone ? `tel:${identity.phone.replace(/[^+\d]/g, "")}` : undefined;
  // On a phone the areas stay out of the footer: Semua fitur leads to all of them, and the three groups share two columns.
  const footList = (id: string, title: string, items: { label: string; href: string; wide?: boolean }[], place = "") => (
    <nav aria-labelledby={id} className={`min-w-0 border-[var(--border)] @min-[44em]:grid @min-[44em]:grid-cols-[11em_minmax(0,1fr)] @min-[44em]:items-baseline @min-[44em]:border-t @min-[44em]:py-1 @min-[44em]:first:border-t-0 ${place}`}>
      <p id={id} className={FOOT_HEAD}>{title}</p>
      <ul className="m-0 grid list-none grid-cols-1 p-0 @min-[44em]:flex @min-[44em]:flex-wrap @min-[44em]:gap-x-6">
        {items.map((i) => (
          <li key={i.href} className={i.wide ? "hidden @min-[44em]:block" : undefined}>
            <a href={i.href} className={`${LINK} text-[var(--label-2)]`}>{i.label}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
  // --spacing: gaps follow the text size, but at 200 % text on a phone they stop, so that long words keep their room.
  return (
    <div className="[--spacing:min(0.25rem,1.25vw)] @container/site flex min-h-dvh flex-col bg-[var(--bg)] text-[1rem] text-[var(--label)] antialiased [overflow-wrap:break-word]">
      {/* It stays in view only where it fits in one row: at 200 % text on a phone it would cover a third of the page. */}
      <header className="relative z-20 border-b border-[var(--border)] bg-[var(--surface)] @min-[22em]/site:sticky @min-[22em]/site:top-0">
        <div className={`${MEASURE} @container`}>
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 py-2.5 @min-[30em]:gap-x-2">
            <a
              href={LINKS.home}
              aria-current={active === "/" ? "page" : undefined}
              className="group/logo mr-auto inline-flex min-h-11 items-center gap-2 text-[1.125rem] @min-[30em]:text-[1.25rem] font-bold tracking-tight text-[var(--label)] no-underline outline-none"
            >
              <BrandMark />
              <span className={LOGO_FOCUS}>KlinikMu</span>
            </a>
            <nav aria-label="Navigasi KlinikMu" className="hidden items-center @min-[60em]:flex">
              {TOP.map((i) => item(i.label, i.href))}
              {masuk && item("Masuk", masuk)}
            </nav>
            {/* Not on its own page: there it would lead nowhere. */}
            {active !== LINKS.demo && <a
              href={LINKS.demo}
              className="inline-flex min-h-11 items-center rounded-[var(--radius-field)] bg-[var(--tint-soft)] px-3 text-[1rem] @min-[30em]:px-4 font-semibold text-[var(--tint-ink)] no-underline hover:bg-[var(--tint-select-hover)] active:bg-[var(--tint-select-active)]"
            >
              Ajukan Demo
            </a>}
            {/* Without room for the row: the same links and the rest of the site in a native disclosure, so the menu needs no JavaScript. */}
            <MenuBox className="group @min-[60em]:hidden">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-[var(--radius-field)] px-2 font-medium text-[var(--label-2)] hover:bg-[var(--surface-2)] active:bg-[var(--pressed)] group-open:bg-[var(--surface-2)] group-open:text-[var(--label)] [&::-webkit-details-marker]:hidden">
                <Menu aria-hidden="true" className="size-5 shrink-0 group-open:hidden" />
                <X aria-hidden="true" className="hidden size-5 shrink-0 group-open:block" />
                Menu
              </summary>
              <nav
                aria-label="Menu KlinikMu"
                className="absolute inset-x-0 top-full z-10 grid max-h-[75dvh] grid-cols-[repeat(auto-fit,minmax(9em,1fr))] overflow-y-auto border-y border-[var(--border)] bg-[var(--surface)] px-1 py-2 shadow-md"
              >
                {[...TOP, ...MORE].map((i) => item(i.label, i.href, true))}
                {masuk && <div className="col-span-full mt-1 grid border-t border-[var(--border)] pt-1">{item("Masuk", masuk, true)}</div>}
              </nav>
            </MenuBox>
          </div>
        </div>
      </header>

      <main className={wide ? "w-full flex-1" : `${MEASURE} flex-1 py-8 min-[700px]:py-14`}>{children}</main>

      <footer className="border-t border-[var(--border)] bg-[var(--rail)]">
        <div className={`${MEASURE} @container py-8 text-[1rem] text-[var(--label-2)]`}>
          <div className="grid grid-cols-1 gap-x-14 gap-y-6 @min-[60em]:grid-cols-[minmax(0,3fr)_minmax(0,8fr)]">
            <div className="max-w-[40ch] min-w-0">
              <p className="m-0 inline-flex items-center gap-2.5 text-[1.125rem] font-bold text-[var(--label)]">
                <BrandMark />
                KlinikMu
              </p>
              <p className="m-0 mt-3 leading-relaxed">
                Dikembangkan oleh {MAKER.name}, merek {MAKER.legalName}, {MAKER.place}.
              </p>
              <a href={MAKER.url} className={`${LINK} text-[var(--tint)]`}>teman.asia</a>
              {identity.legalName && <p className="m-0 mt-2">Penyedia layanan: {identity.legalName}</p>}
              {identity.nib && <p className="m-0 mt-1">NIB {identity.nib}</p>}
              {(identity.email || identity.phone) && <p className={`${FOOT_HEAD} mt-4`}>Dukungan</p>}
              {identity.email && (
                <p className="m-0"><a href={`mailto:${identity.email}`} className={`${LINK} text-[var(--tint)]`}>{identity.email}</a></p>
              )}
              {identity.phone && phoneHref && (
                <p className="m-0"><a href={phoneHref} className={`${LINK} text-[var(--tint)]`}>{formatPhone(identity.phone)}</a></p>
              )}
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-4 @min-[20em]:grid-cols-2 @min-[44em]:block">
              {footList("kaki-fitur", "Fitur", [{ label: "Semua fitur", href: LINKS.fitur }, ...AREAS.map((a) => ({ label: a.name, href: a.href, wide: true })), { label: "Situs klinik", href: LINKS.situs }])}
              {footList("kaki-mulai", "Sebelum memilih", [
                { label: "Untuk siapa", href: LINKS.siapa }, { label: "Keamanan", href: LINKS.keamanan }, { label: "Biaya", href: LINKS.biaya },
                { label: "Cara mulai", href: LINKS.mulai }, { label: "Tanya jawab", href: LINKS.tanya },
              ], "@min-[20em]:row-span-2")}
              {footList("kaki-kami", "Tentang kami", [
                { label: "Tentang KlinikMu", href: LINKS.tentang }, { label: "Kontak", href: LINKS.kontak }, { label: "Kebijakan Privasi", href: LINKS.privasi },
              ])}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
