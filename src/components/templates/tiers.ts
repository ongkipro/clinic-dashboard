// Classes that several page templates share for the tiers of the page (ADAPTIVE.md section 1; steps t2 to t6 in styles/tokens.css, the container
// `page` in shell.module.css). Literal strings: Tailwind reads the source text.

/** Side cards on an upright tablet (t2 only): two beside each other, a last single one over the full row. */
export const SIDE_PAIRS = "@t2/page:@max-t3/page:grid-cols-2 @t2/page:@max-t3/page:[&>:last-child:nth-child(odd)]:col-span-2";
/** Side cards on a page (or a tab of it) without a main column: beside each other from t2 up. */
export const SIDES_ONLY = "@t2/page:grid-cols-2 @t2/page:[&>:last-child:nth-child(odd)]:col-span-2";
/** The same under a sheet of paper, which keeps the row until t4. */
export const SHEET_PAIRS = "@t2/page:@max-t4/page:grid-cols-2 @t2/page:@max-t4/page:[&>:last-child:nth-child(odd)]:col-span-2";

/** A column that stays in view under the 56 px top bar and scrolls by itself, only where the window is high enough: a low window or an open
 *  keyboard never locks it. */
export const STICKY_PANE = "[@media(min-height:40rem)]:sticky [@media(min-height:40rem)]:top-[calc(72px+var(--notice,0px))] [@media(min-height:40rem)]:max-h-[calc(100dvh-88px-var(--notice,0px))] [@media(min-height:40rem)]:overflow-y-auto [scrollbar-width:thin]";

/** The cards of a page (its direct `<section>`s) two beside each other from t5, each as high as its content. What is not a card (a notice, a
 *  line, figures) keeps the full row. The full row also suits a card with a table of six or more columns: give it `ROW`. */
export const CARD_PAIRS = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 [&>section]:h-auto @t5/page:grid-cols-2 @t5/page:[&>:not(section)]:col-span-full @t5/page:[&>section:only-of-type]:col-span-full " +
  // an odd last card takes the row, so the page ends on its frame; not where a card asked for its own row (ROW), which breaks the count
  "@t5/page:[&:not(:has(>[class*=col-span-full]))>section:last-of-type:nth-of-type(odd)]:col-span-full";
export const ROW = "@t5/page:col-span-full";

/** The list beside an open record (`pane` of ListPage): the same place as STICKY_PANE, but its rows scroll, not its toolbar. */
export const STICKY_LIST = "beside:[@media(min-height:40rem)]:sticky beside:[@media(min-height:40rem)]:top-[calc(72px+var(--notice,0px))] beside:[@media(min-height:40rem)]:max-h-[calc(100dvh-88px-var(--notice,0px))]";

/** On the row of a RecordLink: the fill of the open record's row, from the press on. */
export const PICKED = "has-[a[data-record]:is([aria-current=page],[data-pressed])]:bg-tint-select forced-colors:has-[a[data-record][aria-current=page]]:outline-2 forced-colors:has-[a[data-record][aria-current=page]]:-outline-offset-2";

// The head of a page (PageTitle, DashboardHeader, PermissionState, LoadingHead). Its height is that of a title with its muted line, also without one,
// so the first block of every page starts at the same distance (ADAPTIVE.md 14). Plate, title and buttons stand at the top of it and the muted line has
// the whole row under them: nothing of it moves when the line or a button comes or is not there. By touch the title row is as high as a button (44 px),
// so no button reaches over the words above or under it; the rows of the head keep 4 px between them. The buttons go to a line of their own only when a
// title of one line leaves no room; the parts of `HEAD_BODY` are in reading order, `order` puts the buttons beside the title. On a phone they stand
// under the muted line. On an upright tablet the muted line has two lines at most and a page with two or more side links keeps them under "Lainnya". On a low screen all of it is one flex line of the header, without the muted line.
export const HEAD_LINE = "flex min-w-0 items-center gap-4 min-[700px]:min-h-[3.625rem] min-[700px]:pointer-coarse:min-h-[calc(44px+1.625rem)] min-[700px]:items-start low:contents";
export const HEAD_BODY = "flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 min-[700px]:gap-y-1 min-[700px]:pt-0.5 low:contents";
export const HEAD_TITLE = "flex min-w-0 flex-[1_1_auto] flex-wrap items-center gap-x-2.5 gap-y-1 min-[700px]:pointer-coarse:min-h-[44px] low:min-h-[2.25rem]";
export const HEAD_SUB = "order-1 m-0 max-w-none basis-full text-pretty text-sm text-muted-foreground [overflow-wrap:anywhere] max-[699px]:mt-0.5 min-[700px]:max-[900px]:line-clamp-2";
export const HEAD_ACTIONS = "flex min-w-0 flex-wrap items-center gap-2 max-[699px]:order-2 max-[699px]:mt-3 min-[700px]:pointer-fine:-my-0.5 low:order-2 low:my-0 low:ml-auto print:hidden";
