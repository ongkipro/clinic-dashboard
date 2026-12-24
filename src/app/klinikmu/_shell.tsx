// KlinikMu site chrome (HYG-AUDIT-93, DEC-219; DESIGN.md UI-16 tokens, light only, system font). Plain <a> links: no client
// navigation, no prefetch. One prominent tinted action per view: the header's Ajukan Demo is the soft variant. Below 700 px the
// other links move into Menu, a native disclosure.
import { Flower2, Menu } from "lucide-react";
import type { ReactNode } from "react";
import { formatPhone } from "../../lib/phone";
import { appPool } from "../../modules/org/context/store";
import { vendorIdentity } from "../../modules/vendor/profile/profile";
import type { VendorProfileField } from "../../modules/vendor/schema";
import { LINKS, MEASURE, signInUrl } from "./_site";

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
    console.error("site: vendor identity unavailable; the footer renders without it", e instanceof Error ? e.message : e);
    return {};
  }
}

type Active = "home" | "keamanan" | "kebijakan-privasi" | "ajukan-demo";

const LINK = "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center underline-offset-4 hover:underline [overflow-wrap:anywhere]";
const FOOT_HEAD = "m-0 font-semibold text-[var(--label)]";

function BrandMark() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-field)] bg-[var(--tint)] text-[var(--on-tint)]"
    >
      <Flower2 className="size-4" />
    </span>
  );
}

export function SiteShell({
  active,
  identity,
  wide = false,
  children,
}: {
  active: Active;
  identity: SiteIdentity;
  wide?: boolean;
  children: ReactNode;
}) {
  const masuk = signInUrl();
  const pages = [
    { label: "Fitur", href: `${LINKS.home}#fitur` },
    { label: "Keamanan", href: LINKS.keamanan, current: active === "keamanan" },
    { label: "Biaya", href: `${LINKS.home}#biaya` },
    { label: "Tanya Jawab", href: `${LINKS.home}#tanya-jawab` },
  ];
  const nav = [...pages, ...(masuk ? [{ label: "Masuk", href: masuk, current: false }] : [])].map((item) => (
    <a
      key={item.label}
      href={item.href}
      aria-current={item.current ? "page" : undefined}
      className={`inline-flex min-h-11 items-center rounded-[var(--radius-field)] px-3 text-[1rem] no-underline hover:bg-[var(--surface-2)] active:bg-[var(--pressed)] ${
        item.current ? "font-semibold text-[var(--label)]" : "font-medium text-[var(--label-2)]"
      }`}
    >
      {item.label}
    </a>
  ));
  const phoneHref = identity.phone ? `tel:${identity.phone.replace(/[^+\d]/g, "")}` : undefined;
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg-grouped)] text-[1rem] text-[var(--label)] antialiased [overflow-wrap:break-word]">
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className={`${MEASURE} flex flex-wrap items-center gap-x-2 gap-y-2 py-3`}>
          <a
            href={LINKS.home}
            aria-current={active === "home" ? "page" : undefined}
            className="mr-auto inline-flex min-h-11 items-center gap-2.5 text-[1.25rem] font-bold tracking-tight text-[var(--label)] no-underline"
          >
            <BrandMark />
            KlinikMu
          </a>
          <nav aria-label="Navigasi KlinikMu" className="flex flex-wrap items-center gap-1 max-[700px]:hidden">
            {nav}
          </nav>
          <a
            href={LINKS.demo}
            aria-current={active === "ajukan-demo" ? "page" : undefined}
            className="inline-flex min-h-11 items-center rounded-[var(--radius-field)] bg-[var(--tint-soft)] px-4 text-[1rem] font-semibold text-[var(--tint)] no-underline hover:bg-[var(--tint-select-hover)] hover:text-[var(--tint-active)]"
          >
            Ajukan Demo
          </a>
          {/* Phones: the same links in a native disclosure, so the menu needs no JavaScript. */}
          <details className="min-[700px]:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[var(--radius-field)] px-3 font-medium text-[var(--label-2)] hover:bg-[var(--surface-2)] active:bg-[var(--pressed)] [&::-webkit-details-marker]:hidden">
              <Menu aria-hidden="true" className="size-5 shrink-0" />
              Menu
            </summary>
            <nav
              aria-label="Menu KlinikMu"
              className="absolute inset-x-0 top-full z-10 grid border-y border-[var(--border)] bg-[var(--surface)] px-1 py-2 shadow-md"
            >
              {nav}
            </nav>
          </details>
        </div>
      </header>

      <main className={wide ? "w-full flex-1" : `${MEASURE} flex-1 py-8 min-[700px]:py-12`}>{children}</main>

      <footer className={`${wide ? "" : "mt-8 "}border-t border-[var(--border)] bg-[var(--rail)]`}>
        <div className={`${MEASURE} grid gap-8 py-8 text-[0.9375rem] text-[var(--label-2)] min-[700px]:grid-cols-3`}>
          <div>
            <p className={`${FOOT_HEAD} inline-flex items-center gap-2.5`}>
              <BrandMark />
              KlinikMu
            </p>
            {identity.legalName && <p className="m-0 mt-2">{identity.legalName}</p>}
            {identity.nib && <p className="m-0 mt-1">NIB {identity.nib}</p>}
          </div>
          {(identity.email || identity.phone) && (
            <div>
              <p className={FOOT_HEAD}>Dukungan</p>
              {identity.email && (
                <p className="m-0">
                  <a href={`mailto:${identity.email}`} className={`${LINK} text-[var(--tint)]`}>
                    {identity.email}
                  </a>
                </p>
              )}
              {identity.phone && phoneHref && (
                <p className="m-0">
                  <a href={phoneHref} className={`${LINK} text-[var(--tint)]`}>
                    {formatPhone(identity.phone)}
                  </a>
                </p>
              )}
            </div>
          )}
          <nav aria-labelledby="kaki-halaman">
            <p id="kaki-halaman" className={FOOT_HEAD}>
              Halaman
            </p>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(8em,1fr))] justify-items-start gap-x-3">
              {[...pages, { label: "Kebijakan Privasi", href: LINKS.privasi }].map((item) => (
                <a key={item.label} href={item.href} className={`${LINK} text-[var(--label-2)]`}>
                  {item.label}
                </a>
              ))}
            </div>
          </nav>
        </div>
      </footer>
    </div>
  );
}
