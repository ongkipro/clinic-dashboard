// Class names shared by the parts of the public clinic site. Colours and corners come from tokens (styles/tokens.css, styles/site.css), never from here.
import { cn } from "cn";
import { buttonVariants } from "../../components/ui/button-variants";

/** One measure for every row of the site. */
export const WRAP = "mx-auto w-full max-w-[var(--site-width)] px-4 min-[700px]:px-6 min-[1100px]:px-8";

/** The ground of the footer: a little more of the clinic's colour than a section, so that it does not run into the last one. */
export const FOOT = "bg-[color-mix(in_oklab,var(--site-ground)_94%,var(--tint))]";

/** The class of a title a clinic or doctor wrote: a long one is set smaller (styles/site.css), so that no word breaks in the middle. */
export const longTitle = (text: string) => (text.length > 38 || text.split(/\s+/).some((word) => word.length > 12) ? "site-long" : undefined);

/** A link that looks like a button. `inverse` and `inverseOutline` stand on a ground in the clinic's colour. */
export function siteButton(variant: "default" | "secondary" | "outline" | "inverse" | "inverseOutline", className?: string) {
  const look =
    variant === "inverse" ? "border-transparent bg-white text-tint-ink shadow-none hover:bg-tint-soft active:bg-tint-soft"
    : variant === "inverseOutline" ? "border-white/70 bg-transparent text-white shadow-none hover:bg-white/12 active:bg-white/20 focus-visible:outline-white"
    : "";
  return cn(buttonVariants({ variant: variant.startsWith("inverse") ? "outline" : (variant as "default") }),
    "min-h-[48px] rounded-[var(--site-r-button)] px-6 text-[1rem] font-semibold no-underline [overflow-wrap:anywhere]", look, className);
}

/** For the page's own Buat Janji and WhatsApp: below 700 px the sticky bar shows the same two, so they hide there, except while the consent banner
    hides that bar. */
export const WITH_BAR = "max-[699px]:group-not-has-[#persetujuan-pixel-judul]/site:hidden";

/** Text links: at least 44 px high, readable on every ground of the site. */
export const TEXT_LINK =
  "inline-flex min-h-[44px] items-center font-semibold text-tint-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

/** A card (.site-card in styles/site.css): its edge, shadow and corner follow the mood. As a link it changes colour only. */
export const CARD =
  "site-card min-w-0 text-[var(--label)]";
export const CARD_LINK = `${CARD} no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]`;
