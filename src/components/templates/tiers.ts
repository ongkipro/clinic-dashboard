// Classes that several page templates share for the tiers of the page (ADAPTIVE.md section 1; steps t2 to t6 in styles/tokens.css, the container
// `page` in shell.module.css). Literal strings: Tailwind reads the source text.

/** Side cards on an upright tablet (t2 only): two beside each other, a last single one over the full row. */
export const SIDE_PAIRS = "@t2/page:@max-t3/page:grid-cols-2 @t2/page:@max-t3/page:[&>:last-child:nth-child(odd)]:col-span-2";

/** A column that stays in view under the 56 px top bar and scrolls by itself, only where the window is high enough: a low window or an open
 *  keyboard never locks it. */
export const STICKY_PANE = "[@media(min-height:40rem)]:sticky [@media(min-height:40rem)]:top-[72px] [@media(min-height:40rem)]:max-h-[calc(100dvh-88px)] [@media(min-height:40rem)]:overflow-y-auto [scrollbar-width:thin]";

/** The cards of a page (its direct `<section>`s) two beside each other from t5, each as high as its content. What is not a card (a notice, a
 *  line, figures) keeps the full row. The full row also suits a card with a table of six or more columns: give it `ROW`. */
export const CARD_PAIRS = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 [&>section]:h-auto @t5/page:grid-cols-2 @t5/page:[&>:not(section)]:col-span-full @t5/page:[&>section:only-of-type]:col-span-full " +
  // an odd last card takes the row, so the page ends on its frame; not where a card asked for its own row (ROW), which breaks the count
  "@t5/page:[&:not(:has(>[class*=col-span-full]))>section:last-of-type:nth-of-type(odd)]:col-span-full";
export const ROW = "@t5/page:col-span-full";

/** The list beside an open record (`pane` of ListPage): the same place as STICKY_PANE from t4, but its rows scroll, not its toolbar. */
export const STICKY_LIST = "@t4/page:[@media(min-height:40rem)]:sticky @t4/page:[@media(min-height:40rem)]:top-[72px] @t4/page:[@media(min-height:40rem)]:max-h-[calc(100dvh-88px)]";

/** On the row of a RecordLink: the fill of the open record's row, from the press on. */
export const PICKED = "has-[a[data-record]:is([aria-current=page],[data-pressed])]:bg-tint-select forced-colors:has-[a[data-record][aria-current=page]]:outline-2 forced-colors:has-[a[data-record][aria-current=page]]:-outline-offset-2";
