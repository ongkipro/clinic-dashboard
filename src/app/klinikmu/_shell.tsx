// KlinikMu site chrome (HYG-AUDIT-93, DEC-219; DESIGN.md UI-16 tokens, light only, system font). Plain <a> links: no client
// navigation, no prefetch. One prominent tinted action per view: the header's Ajukan Demo is the soft variant.
import type { ReactNode } from "react";
import { appPool } from "../../modules/org/context/store";
import { vendorIdentity } from "../../modules/vendor/profile/profile";
import type { VendorProfileField } from "../../modules/vendor/schema";
import { signInUrl } from "./_site";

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

// Plain <a> full-document links on purpose (as the tenant site does): every site page is its own per-request response with a
// fresh CSP nonce and no-store, never an RSC prefetch or a client-side navigation through the rewrite.
export const LINKS = { home: "/", keamanan: "/keamanan", privasi: "/kebijakan-privasi", demo: "/ajukan-demo" } as const;

export const PRIMARY =
  "inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--tint)] px-5 text-center text-[1rem] font-semibold text-[var(--on-tint)] no-underline hover:bg-[var(--tint-pressed)]";
export const SECONDARY =
  "inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--surface)] px-5 text-center text-[1rem] font-semibold text-[var(--label)] no-underline hover:bg-[var(--surface-2)]";
export const CARD = "rounded-[var(--radius-group)] border border-[var(--separator)] bg-[var(--surface)] p-5";

type Active = "home" | "keamanan" | "kebijakan-privasi";

export function SiteShell({ active, identity, children }: { active: Active; identity: SiteIdentity; children: ReactNode }) {
  const masuk = signInUrl();
  // Below 700 px the header keeps Masuk and Ajukan Demo only; Keamanan stays reachable from Beranda and the footer.
  const nav = [
    { label: "Fitur", href: `${LINKS.home}#fitur`, wide: true },
    { label: "Keamanan", href: LINKS.keamanan, current: active === "keamanan", wide: true },
    { label: "Biaya", href: `${LINKS.home}#biaya`, wide: true },
    { label: "Tanya Jawab", href: `${LINKS.home}#tanya-jawab`, wide: true },
    ...(masuk ? [{ label: "Masuk", href: masuk, wide: false }] : []),
  ];
  const phoneHref = identity.phone ? `tel:${identity.phone.replace(/[^+\d]/g, "")}` : undefined;
  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--label)] antialiased [overflow-wrap:break-word]">
      <header className="border-b border-[var(--separator)] bg-[var(--bg)]">
        <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 min-[700px]:px-6">
          <a
            href={LINKS.home}
            aria-current={active === "home" ? "page" : undefined}
            className="inline-flex min-h-[var(--target)] items-center text-[1.25rem] font-bold tracking-tight text-[var(--label)] no-underline"
          >
            KlinikMu
          </a>
          <nav aria-label="Navigasi KlinikMu" className="flex flex-wrap items-center gap-1">
            {nav.map((item) => (
              <a
                key={item.label}
                href={item.href}
                aria-current={item.current ? "page" : undefined}
                className={`${item.wide ? "max-[699px]:hidden " : ""}inline-flex min-h-[var(--target)] items-center rounded-full px-3 text-[0.9375rem] no-underline hover:bg-[var(--surface-2)] ${
                  item.current ? "font-semibold text-[var(--label)]" : "font-medium text-[var(--label-2)]"
                }`}
              >
                {item.label}
              </a>
            ))}
            <a
              href={LINKS.demo}
              className="inline-flex min-h-[var(--target)] items-center rounded-full bg-[var(--tint-soft)] px-4 text-[0.9375rem] font-semibold text-[var(--tint)] no-underline hover:bg-[var(--surface-2)]"
            >
              Ajukan Demo
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1040px] px-4 py-8 min-[700px]:px-6 min-[700px]:py-12">{children}</main>

      <footer className="mt-12 border-t border-[var(--separator)] bg-[var(--bg-grouped)]">
        <div className="mx-auto grid max-w-[1040px] gap-6 px-4 py-8 text-[0.875rem] text-[var(--label-2)] min-[700px]:grid-cols-3 min-[700px]:px-6">
          <div>
            <p className="m-0 font-semibold text-[var(--label)]">KlinikMu</p>
            {identity.legalName && <p className="m-0 mt-1">{identity.legalName}</p>}
            {identity.nib && <p className="m-0 mt-1">NIB {identity.nib}</p>}
          </div>
          {(identity.email || identity.phone) && (
            <div>
              <p className="m-0 font-semibold text-[var(--label)]">Dukungan</p>
              {identity.email && (
                <p className="m-0">
                  <a href={`mailto:${identity.email}`} className="inline-flex min-h-[var(--target)] items-center text-[var(--tint)] underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                    {identity.email}
                  </a>
                </p>
              )}
              {identity.phone && phoneHref && (
                <p className="m-0">
                  <a href={phoneHref} className="inline-flex min-h-[var(--target)] items-center text-[var(--tint)] underline-offset-4 hover:underline">
                    {identity.phone}
                  </a>
                </p>
              )}
            </div>
          )}
          <nav aria-label="Informasi KlinikMu" className="flex flex-col items-start">
            <a href={LINKS.keamanan} className="inline-flex min-h-[var(--target)] items-center text-[var(--label-2)] underline-offset-4 hover:underline">
              Keamanan
            </a>
            <a href={LINKS.privasi} className="inline-flex min-h-[var(--target)] items-center text-[var(--label-2)] underline-offset-4 hover:underline">
              Kebijakan Privasi
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
