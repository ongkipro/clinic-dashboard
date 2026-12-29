// Classes that the pages of a clinic (Klinik, Penyiapan Klinik, Tagihan Server) repeat between the parts of the library: text, links, the line of buttons, and the two
// orders of a record that DetailPage does not have.
import { SIDE_PAIRS } from "../../../components/templates/tiers";

export const TEXT = "m-0 text-sm text-foreground [overflow-wrap:anywhere]";
export const MUTED = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
/** A link that stands alone, not in running text: as high as a button. */
export const LINK = "inline-flex min-h-[var(--target)] min-w-[44px] items-center font-medium text-primary no-underline underline-offset-2 [overflow-wrap:anywhere] hover:underline";
/** A link inside a sentence: underlined, so it is more than its colour. */
export const IN_TEXT = "font-medium text-primary underline underline-offset-2";
export const ACTIONS = "flex min-w-0 flex-wrap items-center gap-2";
/** On an outline button: it leads to something that cannot simply be taken back. */
export const DANGER = "text-destructive hover:bg-danger-soft";
/** A form inside a stacked FormSection: fields beside each other where the card has room; a long text and what is no field keep the row. */
export const FORM = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @min-[44em]:grid-cols-2 [&>:has(textarea)]:col-span-full [&>:not([data-slot=field])]:col-span-full";
/** Rows of one card, with a hairline between them. */
export const ROWS = "m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] divide-y divide-border p-0 [&>li]:py-4 [&>li:first-child]:pt-0 [&>li:last-child]:pb-0";
/** The first line of such a row: what it is at the left, its state at the right. */
export const ROW_HEAD = "flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1";
export const ROW_NAME = "m-0 min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]";
export const CHECK = "flex min-h-[var(--target)] min-w-0 items-center gap-2 text-sm text-foreground [&>input]:size-4 [&>input]:shrink-0 [&>input]:accent-[var(--tint)]";

const COLUMN = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 empty:hidden";
const RECORD_GRID = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t3/page:grid-cols-[minmax(0,1fr)_20em] @t4/page:grid-cols-[minmax(0,1fr)_23em] @t5/page:grid-cols-[minmax(0,1fr)_25em] @t6/page:grid-cols-[minmax(0,1fr)_34em]";
/** The two columns of a record with the widths of DetailPage, for the two orders on a phone it does not have: `between`: work, facts, then what is only
 *  looked up, which stands under the work again where there are two columns; `first`: the side is read first and still stands at the right. */
export const RECORD = {
  between: `${RECORD_GRID} @t3/page:grid-rows-[auto_1fr] @t3/page:[&>:nth-child(2)]:col-start-2 @t3/page:[&>:nth-child(2)]:row-span-2 @t3/page:[&>:nth-child(2)]:row-start-1`,
  first: `${RECORD_GRID} @t3/page:[&>:first-child]:col-start-2 @t3/page:[&>:first-child]:row-start-1 @t3/page:[&>:last-child]:col-start-1 @t3/page:[&>:last-child]:row-start-1`,
  main: COLUMN,
  side: `${COLUMN} ${SIDE_PAIRS}`,
};
