import type { ReactNode } from "react";
import type { SiteInfo } from "../_contract";
import { FOOT, siteButton, TEXT_LINK, WRAP } from "./style";

export type SiteFrameProps = {
  site: SiteInfo;
  cover?: ReactNode;
  children: ReactNode;
};

/** The phone's bar stands on every page with a way to book or to write; SiteRoot keeps the room for it. */
export const hasBar = (site: SiteInfo) => Boolean(site.book || site.whatsapp);

/** Shared page shell: header (it stays in view from 700 px; a phone keeps the room for the page), full-width cover + main content, footer, and mobile booking bar. */
export function SiteFrame({ site, cover, children }: SiteFrameProps) {
  const onPhone = site.branches.length > 2 ? "max-[699px]:hidden" : ""; // on a phone, many branches are names that lead to their own page
  // One branch with the clinic's own name and nothing beside it would only repeat the line above.
  const branches = site.branches.filter((b) => site.branches.length > 1 || b.name !== site.brand || b.address || b.whatsapp);
  return (
    <>
      <a href="#isi" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-40 focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-[var(--site-r-button)] focus:bg-white focus:px-5 focus:font-semibold focus:text-tint-ink focus:outline-2 focus:outline-offset-2 focus:outline-[var(--ring)]">
        Langsung ke isi
      </a>
      <header className="@container/top z-30 border-b border-[var(--separator)] bg-white min-[700px]:sticky min-[700px]:top-0">
        {/* where there is room (43.75rem: 700 px at the normal text size, more with larger text) the menu takes its room first and a long name
            wraps beside it; else the menu has a row of its own under the name */}
        <div
          className={`${WRAP} flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2 min-[700px]:py-3 @min-[43.75rem]/top:grid @min-[43.75rem]/top:auto-cols-auto @min-[43.75rem]/top:grid-flow-col @min-[43.75rem]/top:grid-cols-[minmax(min(9rem,25%),1fr)]`}
        >
          <a
            href={site.home}
            className="group/logo inline-flex min-h-[44px] min-w-0 items-center gap-2.5 text-[1.0625rem] font-semibold leading-tight text-[var(--label)] no-underline outline-none hover:text-tint-ink"
          >
            {site.logo ? (
              <img src={site.logo} alt="" className="h-9 w-auto shrink-0 object-contain" />
            ) : null}
            {/* no box around a logo: the keyboard sees a thick line under the name */}
            <span className="[overflow-wrap:anywhere] decoration-tint-ink decoration-[3px] underline-offset-[6px] group-focus-visible/logo:underline">{site.brand}</span>
          </a>

          {site.menu.length > 0 ? (
            <nav
              aria-label="Navigasi situs klinik"
              className="order-last flex w-full flex-wrap items-center gap-x-3 gap-y-1 @min-[43.75rem]/top:order-none @min-[43.75rem]/top:w-auto @min-[43.75rem]/top:justify-end @min-[43.75rem]/top:gap-x-5"
            >
              {site.menu.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  aria-current={item.current ? "page" : undefined}
                  className={
                    item.current
                      ? "inline-flex min-h-[44px] items-center px-1 text-[0.9375rem] font-semibold text-tint-ink underline decoration-2 underline-offset-8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      : "inline-flex min-h-[44px] items-center px-1 text-[0.9375rem] font-medium text-[var(--label-2)] no-underline transition-colors hover:text-tint-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                  }
                >
                  {item.label}
                </a>
              ))}
            </nav>
          ) : null}

          {site.book ? (
            <a href={site.book} className={siteButton("outline", "hidden shrink-0 min-[700px]:inline-flex")}>
              Buat Janji
            </a>
          ) : site.whatsapp ? (
            <a href={site.whatsapp.href} target="_blank" rel="noopener noreferrer" aria-label={site.whatsapp.label} className={siteButton("outline", "hidden shrink-0 min-[700px]:inline-flex")}>
              WhatsApp
            </a>
          ) : null}
        </div>
      </header>

      <main id="isi" tabIndex={-1} className="flex-1 bg-white outline-none">
        {cover}
        {children}
      </main>

      <footer
        className={`border-t border-[var(--separator)] ${FOOT} text-[var(--label)]`}
      >
        <div className={`${WRAP} py-12 min-[700px]:py-14`}>
          <div className="grid gap-10 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="min-w-0">
              <p className="flex min-h-[44px] items-center text-[1.125rem] font-semibold text-[var(--label)] [overflow-wrap:anywhere]">
                {site.brand}
              </p>
              {site.line ? (
                <p className="max-w-[42ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
                  {site.line}
                </p>
              ) : null}
            </div>

            {branches.length > 0 ? (
              <div className={`grid min-[700px]:grid-cols-2 min-[700px]:gap-6 ${onPhone ? "gap-1" : "gap-6"}`}>
                {branches.map((branch) => (
                  <div key={branch.slug} className="min-w-0">
                    <a
                      href={branch.href}
                      className="inline-flex min-h-[44px] items-center font-semibold text-[var(--label)] no-underline hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                    >
                      {branch.name}
                    </a>
                    {branch.address ? (
                      <p className={`max-w-[42ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] ${onPhone}`}>
                        {branch.address}
                      </p>
                    ) : null}
                    {branch.whatsapp ? (
                      <a
                        href={branch.whatsapp.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${TEXT_LINK} ${onPhone}`}
                      >
                        {branch.whatsapp.label}
                      </a>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {site.legal.length > 0 ? (
            <nav
              aria-label="Informasi kebijakan"
              className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-[var(--separator)] pt-6"
            >
              {site.legal.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="inline-flex min-h-[44px] items-center text-[0.875rem] font-medium text-[var(--label-2)] no-underline transition-colors hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          ) : null}
        </div>
      </footer>

      {hasBar(site) ? (
        <nav
          aria-label={site.book ? "Buat janji atau hubungi klinik" : "Hubungi klinik"}
          className="fixed inset-x-0 bottom-0 z-30 flex items-stretch gap-x-[12px] border-t border-[var(--separator)] bg-white px-[16px] pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] group-has-[#persetujuan-pixel-judul]/site:hidden min-[700px]:hidden"
        >
          {site.book ? <a href={site.book} className={siteButton("default", BAR_BUTTON)}>Buat Janji</a> : null}
          {site.whatsapp ? (
            <a href={site.whatsapp.href} target="_blank" rel="noopener noreferrer" className={siteButton(site.book ? "outline" : "default", BAR_BUTTON)}>
              {site.book ? "WhatsApp" : site.whatsapp.label}
            </a>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}

// One row at any text size: with 200 % text two rows would cover a quarter of a phone. The share of the width binds only there, and the
// distances stay in px, so that they leave the room to the words.
const BAR_BUTTON = "min-w-0 flex-1 rounded-[min(var(--site-r-button),1.75rem)] px-[6px] text-center text-[length:min(1rem,5.6vw)] [overflow-wrap:normal]";
