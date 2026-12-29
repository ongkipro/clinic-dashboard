// How a visitor comes to the clinic from a page: Buat Janji, or WhatsApp in its place while the clinic cannot take a booking online. With neither there
// is no button at all: the address and the hours say where to go (Places).
import type { BranchView, SiteInfo, WhatsApp } from "../_contract";
import { cn } from "cn";
import { siteButton, TEXT_LINK, WITH_BAR } from "./style";

type Tone = "light" | "tint";

/** The one main button. `book` is the page's own (null: this one is not booked online), `label` another text for WhatsApp. */
export function MainWay({ site, book = site.book, whatsapp = site.whatsapp, tone = "light", label, className }: { site: SiteInfo; book?: string | null; whatsapp?: WhatsApp; tone?: Tone; label?: string; className?: string }) {
  const look = tone === "tint" ? "inverse" : "default";
  if (book) return <a href={book} className={siteButton(look, cn(WITH_BAR, className))}>Buat Janji</a>;
  if (!whatsapp) return null;
  // the phone's bar has the same button only when its main one is not Buat Janji
  return <a href={whatsapp.href} target="_blank" rel="noopener noreferrer" className={siteButton(look, cn("text-center", !site.book && WITH_BAR, className))}>{label ?? whatsapp.label}</a>;
}

/** WhatsApp beside Buat Janji; nothing when it is the main button already. */
export function AskToo({ site, book = site.book, tone = "light", as = "button", className }: { site: SiteInfo; book?: string | null; tone?: Tone; as?: "button" | "link"; className?: string }) {
  if (!book || !site.whatsapp) return null;
  const look = as === "button" ? siteButton(tone === "tint" ? "inverseOutline" : "outline", cn(WITH_BAR, className))
    : cn(TEXT_LINK, tone === "tint" && "text-white focus-visible:outline-white", WITH_BAR, className);
  return <a href={site.whatsapp.href} target="_blank" rel="noopener noreferrer" className={look}>{site.whatsapp.label}</a>;
}

/** Address and hours where neither button can stand; nothing while there is a way to write or book. */
export function Places({ site, branches, className }: { site: SiteInfo; branches: Pick<BranchView, "slug" | "name" | "address" | "today">[]; className?: string }) {
  const known = branches.filter((b) => b.address || b.today);
  if (site.book || site.whatsapp || known.length === 0) return null;
  return (
    <ul className={cn("m-0 grid list-none gap-3 p-0 text-[0.9375rem] leading-relaxed text-[var(--label-2)]", className)}>
      {known.map((b) => (
        <li key={b.slug} className="min-w-0 [overflow-wrap:anywhere]">
          <span className="block font-semibold text-[var(--label)]">{b.name}</span>
          {b.address ? <span className="block">{b.address}</span> : null}
          {b.today ? <span className="block">{b.today}</span> : null}
        </li>
      ))}
    </ul>
  );
}
