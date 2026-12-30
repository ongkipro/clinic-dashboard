// The parts every KlinikMu page is made of: bands, pictures, worked examples, choices, limits, the head and the closing line, and structured data. Server components.
import { ChevronRight } from "lucide-react";
import type { StaticImageData } from "next/image";
import type { ReactNode } from "react";
import { safeJsonLd } from "../(public)/[slug]/_shared";
import { LINKS, MEASURE, PRIMARY, type SitePath, siteOrigin } from "./_site";

export const H2 = "m-0 text-[clamp(min(1.5rem,12.5vw),6.4vw,1.75rem)] font-bold leading-tight tracking-tight text-balance min-[700px]:text-[2.25rem]";
export const H3 = "m-0 text-[1.25rem] font-semibold leading-snug tracking-tight";
export const BODY = "m-0 text-[1.0625rem] leading-relaxed text-[var(--label-2)]";
export const TEXT_LINK = "inline-flex min-h-[var(--target)] items-center gap-1 font-semibold text-[var(--tint)] no-underline underline-offset-4 hover:underline";

/** A part of a page. `ground` changes the floor, so the eye sees where one subject ends. */
export function Band({ ground = "white", labelledBy, id, children }: { ground?: "white" | "pale"; labelledBy?: string; id?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={`scroll-mt-20 py-14 min-[700px]:py-20 ${ground === "pale" ? "bg-[var(--bg-grouped)]" : "bg-[var(--bg)]"}`}>
      <div className={`${MEASURE} @container`}>{children}</div>
    </section>
  );
}

export function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={TEXT_LINK}>
      {children}
      <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
    </a>
  );
}

/**
 * A real screen of the demo clinic, taken in the app's own narrow layout and cut between two cards, so its text stands at its natural size in half
 * a page. People and amounts are made up, and the caption says so. `phone`: the same screen taken at the width of a phone, served below 700 px,
 * so that its text can be read there too.
 */
export function Shot({ pic, phone, alt, name, eager = false }: { pic: StaticImageData; phone?: StaticImageData; alt: string; name: string; eager?: boolean }) {
  return (
    <figure className="@container m-0 min-w-0">
      <div className="overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)]">
        <picture>
          {phone && <source media="(max-width: 699px)" srcSet={phone.src} width={phone.width} height={phone.height} />}
          {/* A plain img: the site host serves no /_next/image. */}
          <img src={pic.src} width={pic.width} height={pic.height} alt={alt} loading={eager ? undefined : "lazy"} fetchPriority={eager ? "high" : undefined} className="block h-auto w-full" />
        </picture>
      </div>
      <figcaption className="m-0 mt-3 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">{name}. Contoh tampilan dengan data contoh.</figcaption>
    </figure>
  );
}

/** Something drawn in HTML to explain a rule: a bill, a day, a batch. Never taken for a screen of the app, and its numbers are made up. */
export function Exhibit({ name, children }: { name: string; children: ReactNode }) {
  return (
    <figure className="@container m-0 min-w-0">
      <div className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-panel)] @min-[30em]:p-6">{children}</div>
      <figcaption className="m-0 mt-3 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">{name}. Angka dan nama hanya contoh.</figcaption>
    </figure>
  );
}

/**
 * One choice changes what stands below it, in CSS alone (site.css .km-pick): native radio buttons, so arrow keys and screen readers work, and
 * without the style sheet every view is simply there. At most seven. `start`: the choice the page opens with (0 is the first).
 */
export function Pick({ id, legend, options, big = false, start = 0 }: { id: string; legend: string; big?: boolean; start?: number; options: readonly { label: string; note?: string; view: ReactNode }[] }) {
  return (
    <div className="km-pick min-w-0">
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-3 p-0 text-[1.0625rem] font-semibold">{legend}</legend>
        <div className={big ? "grid grid-cols-1 gap-2" : "flex flex-wrap gap-2"}>
          {options.map((o, i) => (
            <label key={o.label} className="km-opt relative inline-flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-[var(--radius-field)] border border-[var(--support-border)] bg-[var(--surface)] px-[16px] py-2 leading-snug">
              <input type="radio" name={id} defaultChecked={i === start} className={`km-k${i + 1} m-0 shrink-0 cursor-pointer`} />
              <span className="min-w-0 font-semibold">{o.label}{o.note && <span className="block text-[0.9375rem] font-normal text-[var(--label-2)]">{o.note}</span>}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {options.map((o, i) => <div key={o.label} className={`km-view km-v${i + 1} mt-5 min-w-0`}>{o.view}</div>)}
    </div>
  );
}

/** What waits for an outside account, or is not done here: said beside its subject. */
export function Waits({ title = "Belum aktif", children }: { title?: string; children: ReactNode }) {
  return (
    <p className="m-0 max-w-[68ch] border-l-4 border-[var(--border)] py-1 pl-4 text-[1.0625rem] leading-relaxed text-[var(--label-2)]">
      <strong className="font-semibold text-[var(--label)]">{title}.</strong> {children}
    </p>
  );
}

/** The one tinted ending of a page: one line and the way to the demo. */
export function Closing({ title, text }: { title: string; text: string }) {
  return (
    <section aria-labelledby="h-penutup" className="bg-[var(--tint)] py-9 text-[var(--on-tint)]">
      <div className={`${MEASURE} @container`}>
        <div className="flex flex-col items-start justify-between gap-5 @min-[50em]:flex-row @min-[50em]:items-center">
          <div className="max-w-full min-w-0">
            <h2 id="h-penutup" className="m-0 text-[1.5rem] font-bold leading-tight tracking-tight">{title}</h2>
            <p className="m-0 mt-1.5 max-w-[66ch] text-[1.0625rem] leading-relaxed">{text}</p>
          </div>
          <a
            href={LINKS.demo}
            className="inline-flex min-h-12 max-w-full shrink-0 items-center justify-center rounded-[var(--radius-field)] bg-[var(--surface)] px-6 py-2 text-center text-[1.0625rem] font-semibold text-[var(--tint-ink)] no-underline transition-colors duration-[var(--dur-press)] hover:bg-[var(--tint-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-[var(--on-tint)] active:bg-[var(--tint-select-hover)] active:duration-0"
          >
            Ajukan Demo
          </a>
        </div>
      </div>
    </section>
  );
}

export const DemoButton = () => <a href={LINKS.demo} className={PRIMARY}>Ajukan Demo</a>;

/** The neighbours of a page. */
export function Near({ items }: { items: readonly { href: SitePath; label: string; why: string }[] }) {
  return (
    <nav aria-label="Lanjut membaca" className="grid grid-cols-1 gap-x-14 gap-y-5 @min-[50em]:grid-cols-2">
      {items.map((n) => (
        <div key={n.href} className="min-w-0 border-t border-[var(--border)] pt-4">
          <MoreLink href={n.href}>{n.label}</MoreLink>
          <p className={BODY}>{n.why}</p>
        </div>
      ))}
    </nav>
  );
}

/** The head of every page but the home page: where you are (`up`: the page above, `here`: the name of this one), the title, one paragraph, and beside it the thing the page explains (`big`: more room for it). */
export function PageHead({ title, lead, up, aside, big = false, children }: { title: string; lead: string; big?: boolean; up?: { label: string; href: SitePath; here?: string }; aside?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-labelledby="h-halaman" className="border-b border-[var(--border)] bg-[image:var(--glow)] py-9 min-[700px]:py-14">
      <div className={`${MEASURE} @container`}>
        <div className={aside ? `grid grid-cols-1 gap-8 @min-[56em]:gap-14 ${big ? "items-start @min-[56em]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" : "items-center @min-[56em]:grid-cols-2"}` : ""}>
          <div className="min-w-0">
            {up && (
              <nav aria-label="Lokasi halaman" className="-mt-2 mb-1 flex flex-wrap items-center gap-x-1.5 text-[1rem]">
                <a href={up.href} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-medium text-[var(--tint-ink)] underline-offset-4 hover:underline">{up.label}</a>
                {up.here && <><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--label-2)]" /><span aria-current="page" className="font-semibold">{up.here}</span></>}
              </nav>
            )}
            <h1 id="h-halaman" className="m-0 max-w-[22ch] text-[clamp(min(1.625rem,13vw),8vw,2.125rem)] font-bold leading-[1.12] tracking-tight text-balance min-[700px]:text-[2.875rem]">{title}</h1>
            <p className="m-0 mt-4 max-w-[56ch] text-[1.1875rem] leading-relaxed text-[var(--label-2)]">{lead}</p>
            {children && <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">{children}</div>}
          </div>
          {aside && <div className="min-w-0">{aside}</div>}
        </div>
      </div>
    </section>
  );
}

export const Ld = ({ data }: { data: object[] }) => (
  <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd({ "@context": "https://schema.org", "@graph": data }) }} />
);

/** Where a page stands in the site; nothing while the site has no address. */
export function crumbs(...trail: [name: string, path: SitePath][]): object[] {
  const origin = siteOrigin();
  if (!origin) return [];
  return [{
    "@type": "BreadcrumbList",
    itemListElement: ([["KlinikMu", "/"], ...trail] as [string, SitePath][]).map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${origin}${path}` })),
  }];
}
