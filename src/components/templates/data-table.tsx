// The one table of the clinic app's templates and reports (UX4D-09), and the line that says how much of a list is shown (UX4D-02).
// A table where its own container is wide enough, a labelled list of the same rows below that; the hidden tree is display:none, so it
// is not read aloud. The switch follows the container's text size, never the viewport (WCAG 1.4.10: no sideways scroll at 200 % text).
// Server component without state: sorting is a link the page answers.
import { cn } from "cn";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "../ui/button";
import { PICKED } from "./tiers";
import { whole } from "./whole";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "../ui/table";

export type Tier = "t3" | "t4" | "t5";
/** The classes of a cell with `at`; for a table that is not a DataTable (vendor console). */
export const AT: Record<Tier, string> = {
  t3: "hidden @t3/page:table-cell print:table-cell",
  t4: "hidden @t4/page:table-cell print:table-cell",
  t5: "hidden @t5/page:table-cell print:table-cell",
};
const UNTIL: Record<Tier, string> = {
  t3: "block @t3/page:hidden print:hidden",
  t4: "block @t4/page:hidden print:hidden",
  t5: "block @t5/page:hidden print:hidden",
};

/** The value of a column with `at`, in the first cell of its row until that column appears. Text or a StatusBadge, no link. */
export function UntilTier({ at, children }: { at: Tier; children: React.ReactNode }) {
  return <span className={cn("min-w-0 text-xs leading-4 font-normal text-muted-foreground [overflow-wrap:anywhere]", UNTIL[at])}>{whole(children)}</span>;
}

export type SortDir = "ascending" | "descending";
export type DataColumn<R> = {
  id: string;
  label: string;
  cell: (row: R) => React.ReactNode;
  numeric?: boolean;
  off?: (row: R) => boolean; // the value could not be given ("Belum tersedia"): quiet text, data-state="unavailable"
  sort?: { href: string; dir?: SortDir }; // dir only on the column the rows are sorted by
  total?: React.ReactNode; // from the reader, never the sum of the visible rows
  // A column of less weight: it exists from this tier of the page (ADAPTIVE.md; steps in tokens.css). Until then, and in the narrow list, its
  // value stands under the first cell in an <UntilTier>, which the page writes there. Only in pages inside the clinic shell: the shell
  // declares the container `page`, and without one the column never shows. Never on the first column.
  at?: Tier;
  fill?: boolean; // the column with the longest text (what happened, a reason, an address): from t4 it takes the spare room. One per table.
};

// The container width where the table replaces the list; em is the body text (14 px): 448, 560, 672 and 896 px at normal text size.
export const FROM = {
  "32em": { table: "@min-[32em]:block", list: "@min-[32em]:hidden" },
  "40em": { table: "@min-[40em]:block", list: "@min-[40em]:hidden" },
  "48em": { table: "@min-[48em]:block", list: "@min-[48em]:hidden" },
  "64em": { table: "@min-[64em]:block", list: "@min-[64em]:hidden" },
  "104em": { table: "@min-[104em]:block", list: "@min-[104em]:hidden" }, // a column for each of five or more branches
} as const;
export type TableFrom = keyof typeof FROM;
/** By the columns that never give way (no `at`): 32em up to three beside others that do, 40em up to five (an upright tablet, also inside a card), else 48em. */
export const fromFor = (columns: readonly { at?: Tier }[]): TableFrom => {
  const stay = columns.filter((c) => !c.at).length;
  return stay < columns.length && stay <= 3 ? "32em" : stay <= 5 ? "40em" : "48em";
};

// The head sticks under the 56 px top bar, which needs a clip instead of the scroll box that would hold the head. A clip hides what does
// not fit, so it starts only at a container width that has room for a Rp99.999.999.999 in every column: 48em up to four columns, 64em up
// to six. Below that width, and with more columns, the table keeps the sideways scroll and a head that scrolls away.
const STICKY_COLUMNS = 6;
const STICKY = {
  "48em": { box: "@min-[48em]:overflow-x-clip", head: "@min-[48em]:sticky @min-[48em]:top-[calc(56px+var(--notice,0px))] @min-[48em]:z-[5]" },
  "64em": { box: "@min-[64em]:overflow-x-clip", head: "@min-[64em]:sticky @min-[64em]:top-[calc(56px+var(--notice,0px))] @min-[64em]:z-[5]" },
} as const;
// A table fills its place whatever its columns (ADAPTIVE.md section 14); the column with `fill` takes the spare room. A table of two short
// columns that looks empty across a page belongs beside another card (`pair`, a side column), not in a narrower box.
const FILL = "@t4/page:w-2/5 @t5/page:w-1/2"; // a share, not the rest: the other columns keep room for their longest value
// Volum's calm table: white head of 40 px in ink, rows of 52 px, hairlines, a grey row under the pointer.
const HEAD = "h-10 bg-card px-3 py-2 text-sm leading-5 font-medium text-foreground";
// A label of up to 14 letters stays on one line: it is never wider than the rupiah value the clip width above has room for.
const ONE_LINE = 14;
// So does a short value ("20 botol", a batch number, a date): a number is never parted from its unit.
const oneLine = (v: React.ReactNode) => (typeof v === "string" || typeof v === "number") && String(v).length <= ONE_LINE && "whitespace-nowrap";
// A crowded column is never narrower than its longest word or amount: `anywhere` in a cell would let the browser count single letters.
// "-" means there is nothing: quiet for the eye, said in words to a screen reader. A page writes only "-".
const said = (v: React.ReactNode) => (v === "-" ? <><span aria-hidden="true" className="text-muted-foreground">-</span><span className="sr-only">Tidak ada</span></> : whole(v));
const WHOLE = "[overflow-wrap:break-word] [&_*]:[overflow-wrap:break-word]";
// A quiet button that begins a cell has no edge of its own: its words stand under the column's label, not its padding.
const QUIET_START = "[&>button[data-variant=ghost]:first-child]:-ms-4 [&>button[data-size=sm][data-variant=ghost]:first-child]:-ms-3 [&>form>button[data-variant=ghost]:first-of-type]:-ms-4 [&>form>button[data-size=sm][data-variant=ghost]:first-of-type]:-ms-3";
// The buttons of a row are always in view (DECIDED-q-ux UX-4): where a long name or treatment makes the table wider than its box, the other
// columns move under them. The column with the id "aksi".
// While columns are hidden to the right (data-more, ui/table.tsx) a line and a shadow at its left say so.
const ACTION = "sticky right-0 z-[1] bg-card group-data-[more=both]/box:shadow-[inset_1px_0_0_var(--border),-8px_0_8px_-8px_var(--label-3)] group-data-[more=end]/box:shadow-[inset_1px_0_0_var(--border),-8px_0_8px_-8px_var(--label-3)]";
// A button keeps its words on one line; the column is as wide as its widest button (a percentage max-width would let the browser count the button as nothing).
// One that is sending or says its result keeps the width it had (--held-w, ui/button.tsx), so the column does not move under a press.
const ACTION_CELL = `${ACTION} transition-colors [tr:has(>:first-child_a[href]):hover>&]:bg-accent [&_:is(button,a)]:whitespace-nowrap [&_:is(button,a):not([aria-busy=true],[data-variant=said])]:max-w-none`;
// The first cell of a person: "Rosita Damayanti" stays on one line from t4, the long text beside it (`fill`) gives the room.
const PERSON = "@t4/page:has-data-[slot=avatar]:min-w-[14rem]";
const HEAD_STICKY = "shadow-[inset_0_-1px_0_var(--border)]";
// The narrow list on a tablet: two label-and-value pairs beside each other, so a value never stands a screen away from its label.
const PAIRS = "@t2/page:@min-[40em]:grid-cols-2 @t2/page:@min-[40em]:gap-x-8";
const SORT = { ascending: { Icon: ArrowUp, text: "menaik" }, descending: { Icon: ArrowDown, text: "menurun" } } as const;

/** What a script or a test reads of a row, on the row itself: { "data-state": r.state }. */
export type RowMark = Record<`data-${string}`, string>;

export function DataTable<R>({ caption, columns, rows, rowKey, mark, from = fromFor(columns) }: {
  caption: string;
  columns: [DataColumn<R>, ...DataColumn<R>[]];
  rows: R[];
  rowKey?: (row: R, index: number) => React.Key;
  mark?: (row: R) => RowMark;
  from?: TableFrom; // by itself from its columns (fromFor)
}) {
  const [first, ...rest] = columns;
  const listed = rest.filter((c) => !c.at); // the first cell says the others
  const one = listed.length === 1 && listed[0].id !== "aksi" ? listed[0] : undefined;
  const key = (r: R, i: number) => rowKey?.(r, i) ?? i;
  const totals = columns.some((c) => c.total !== undefined);
  const sticky = columns.length <= STICKY_COLUMNS ? STICKY[columns.length <= 4 ? "48em" : "64em"] : undefined;
  const sorts = columns.filter((c) => c.sort);
  const pair = (c: DataColumn<R>, value: React.ReactNode, off?: boolean) => (
    <div key={c.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
      <dt className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.label}</dt>
      <dd data-state={off ? "unavailable" : undefined} className={cn("m-0 ml-auto min-w-0 text-right text-sm [overflow-wrap:anywhere]", c.numeric && "tabular", off && "text-muted-foreground")}>{said(value)}</dd>
    </div>
  );
  return (
    <div data-rows="" className="@container grid min-w-0 grid-cols-[minmax(0,1fr)]">
      <div
        data-slot="table-box"
        className={cn(
          "hidden min-w-0 rounded-[var(--radius-group)] border border-border bg-card",
          sticky ? "overflow-clip" : "overflow-hidden",
          FROM[from].table,
        )}
      >
        <Table containerClassName={sticky?.box} scrollLabel={caption}>
          <caption className="sr-only">{caption}</caption>
          <TableHeader className={cn("bg-card", sticky && "[&_tr]:border-b-0")}>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <TableHead key={c.id} scope="col" data-stays={c.id === "aksi" ? "" : undefined} aria-sort={c.sort?.dir} className={cn(HEAD, c.id === "aksi" && ACTION, c.fill && FILL, c.at && AT[c.at], c.numeric && "text-right", c.sort && "py-0", sticky && HEAD_STICKY, sticky && c.label.length > ONE_LINE && "whitespace-normal", sticky?.head)}>
                  {c.sort ? (
                    <Link
                      href={c.sort.href}
                      scroll={false}
                      prefetch={false}
                      className={cn(
                        "inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center gap-1.5 py-2 text-inherit no-underline hover:underline focus-visible:outline-2 focus-visible:outline-ring",
                        c.numeric && "justify-end",
                      )}
                    >
                      {c.label}
                      {c.sort.dir === "ascending" && <ArrowUp aria-hidden="true" className="size-3.5 shrink-0" />}
                      {c.sort.dir === "descending" && <ArrowDown aria-hidden="true" className="size-3.5 shrink-0" />}
                      {!c.sort.dir && <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
                    </Link>
                  ) : c.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={key(r, i)} {...mark?.(r)}>
                <th scope="row" className={cn("h-13 min-w-32 px-3 py-2 text-left text-sm font-medium text-foreground [&_a]:font-medium [&_.font-semibold]:font-medium", PERSON, WHOLE)}>{first.cell(r)}</th>
                {rest.map((c) => {
                  const value = c.cell(r);
                  return (
                    <TableCell
                      key={c.id}
                      data-state={c.off?.(r) ? "unavailable" : undefined}
                      className={cn("px-3 py-2", WHOLE, c.id === "aksi" && ACTION_CELL, !c.numeric && QUIET_START, oneLine(value), c.at && AT[c.at], c.numeric && "tabular text-right", c.off?.(r) && "text-muted-foreground")}
                    >
                      {said(value)}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
          {totals && (
            <TableFooter>
              <TableRow className="hover:bg-transparent">
                <th scope="row" className="px-3 py-2.5 text-left text-sm font-semibold text-foreground">Total</th>
                {rest.map((c) => <TableCell key={c.id} className={cn("font-semibold", c.at && AT[c.at], c.numeric && "tabular text-right")}>{c.total}</TableCell>)}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
      <div className={cn("grid min-w-0 gap-2.5", FROM[from].list)}>
      {/* the list has no column heads, so the same sort links stand above it, in words and quiet: they are no filters. Three rows need no sorting. */}
      {sorts.length > 0 && rows.length > 3 && (
        <div role="group" aria-label={`Urutkan ${caption}`} className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0 print:hidden">
          <span aria-hidden="true" className="mr-1 text-xs text-muted-foreground">Urutkan</span>
          {sorts.map((c) => {
            const dir = c.sort?.dir && SORT[c.sort.dir];
            return (
              <Link key={c.id} href={c.sort!.href} scroll={false} prefetch={false} aria-current={dir ? "true" : undefined}
                className={cn(buttonVariants({ variant: dir ? "secondary" : "ghost", size: "sm" }), "min-w-[var(--target)] no-underline", !dir && "text-muted-foreground")}>
                {c.label}
                {dir && <><span className="sr-only"> {dir.text}</span><dir.Icon aria-hidden="true" className="size-3.5 shrink-0" /></>}
              </Link>
            );
          })}
        </div>
      )}
      <ul aria-label={caption} data-slot="row-list" className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0">
        {rows.map((r, i) => (
          // a name and one value: one line, the value's label is only read aloud
          <li key={key(r, i)} {...mark?.(r)} className={cn("px-[16px] py-3", one ? "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1" : "grid gap-2", PICKED)}>
            <p className="m-0 min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{first.cell(r)}</p>
            {one ? <p data-state={one.off?.(r) ? "unavailable" : undefined} className={cn("m-0 ml-auto min-w-0 text-right text-sm [overflow-wrap:anywhere]", one.numeric && "tabular", one.off?.(r) && "text-muted-foreground")}><span className="sr-only">{one.label}: </span>{said(one.cell(r))}</p> : <dl className={cn("m-0 grid gap-y-1", listed.length > 1 && PAIRS)}>{listed.map((c) => pair(c, c.cell(r), c.off?.(r)))}</dl>}
          </li>
        ))}
        {totals && (
          <li className={cn("px-[16px] py-3", one ? "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1" : "grid gap-2")}>
            <p className="m-0 text-sm font-semibold text-foreground">Total</p>
            {one
              ? <p className="tabular m-0 ml-auto text-right text-sm font-semibold"><span className="sr-only">{one.label}: </span>{one.total}</p>
              : <dl className={cn("m-0 grid gap-y-1 font-semibold", listed.length > 1 && PAIRS)}>{listed.filter((c) => c.total !== undefined).map((c) => pair(c, c.total))}</dl>}
          </li>
        )}
      </ul>
      </div>
    </div>
  );
}

// Under a list that does not show everything. With `shown` and `total` it renders only when rows are missing: "Menampilkan 20 mutasi
// terbaru dari 21."; total "lebih" = the reader stops counting there ("dari 50 lebih" would be a guess, so the number is left out).
// With `text` or a link (a cursor page, e.g. Log Audit) it always renders, with the links the page has. `pages`: numbered pages, only for a reader
// that knows the total. `prefetch={false}`: where opening the next rows is itself written to a log.
export function Pager({ shown, total, noun, hint, text, newestHref, olderHref, pages, prefetch }: {
  shown?: number;
  total?: number | "lebih";
  noun?: string;
  hint?: string;
  text?: string;
  newestHref?: string;
  olderHref?: string;
  pages?: { current: number; count: number; href: (page: number) => string };
  prefetch?: false;
}) {
  const cut = shown !== undefined && total !== undefined && (total === "lebih" || total > shown);
  const line = text ?? (cut ? `Menampilkan ${shown} ${noun}${total === "lebih" ? "" : ` dari ${total}`}.${hint ? ` ${hint}` : ""}` : undefined);
  const numbered = pages && pages.count > 1 ? pages : undefined;
  if (!line && !numbered && !newestHref && !olderHref) return null;
  const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 print:hidden">
      {line && <p className="m-0 text-xs tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{line}</p>}
      {(newestHref || olderHref) && (
        <div className="flex flex-wrap gap-2">
          {newestHref && <Link href={newestHref} prefetch={prefetch} className={button}>Terbaru</Link>}
          {olderHref && <Link href={olderHref} prefetch={prefetch} className={button}>Lebih lama</Link>}
        </div>
      )}
      {numbered && <PageLinks {...numbered} prefetch={prefetch} />}
    </div>
  );
}

/** One page of a list that was read whole (?hal=2). An unusable or too high number is the nearest page there is. */
export function pageOf<T>(rows: T[], hal: string | string[] | undefined, size = 50): { rows: T[]; current: number; count: number; text?: string } {
  const count = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(count, Math.max(1, typeof hal === "string" && /^\d{1,4}$/.test(hal) ? Number(hal) : 1));
  const from = (current - 1) * size;
  const page = rows.slice(from, from + size);
  return { rows: page, current, count, text: count > 1 ? `Baris ${from + 1} sampai ${from + page.length} dari ${rows.length}.` : undefined };
}

// 1 … 4 5 6 … 10: the first, the last and the neighbours of the current page; "…" stands for two or more left out.
export function pageNumbers(current: number, count: number): (number | "…")[] {
  const keep = Array.from({ length: count }, (_, i) => i + 1).filter((n) => n === 1 || n === count || Math.abs(n - current) <= 1);
  return keep.flatMap((n, i) => {
    const gap = n - (keep[i - 1] ?? 0) - 1;
    return gap === 0 ? [n] : gap === 1 ? [n - 1, n] : ["…" as const, n];
  });
}

function PageLinks({ current, count, href, prefetch }: { current: number; count: number; href: (page: number) => string; prefetch?: false }) {
  const square = "min-w-8 max-md:min-w-[44px] pointer-coarse:min-w-[44px] px-2 no-underline";
  const step = (to: number, label: string, Icon: typeof ChevronLeft) => to >= 1 && to <= count && (
    <Link href={href(to)} prefetch={prefetch} aria-label={label} className={cn(buttonVariants({ variant: "outline", size: "sm" }), square)}><Icon aria-hidden="true" /></Link>
  );
  return (
    <nav aria-label="Halaman daftar" className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-sm font-medium">{`Halaman ${current} dari ${count}`}</span>
      {step(current - 1, "Halaman sebelumnya", ChevronLeft)}
      {pageNumbers(current, count).map((n, i) => n === "…"
        ? <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-sm text-muted-foreground">…</span>
        : <Link key={n} href={href(n)} prefetch={prefetch} aria-label={`Halaman ${n}`} aria-current={n === current ? "page" : undefined} className={cn(buttonVariants({ variant: n === current ? "default" : "outline", size: "sm" }), square)}>{n}</Link>)}
      {step(current + 1, "Halaman berikutnya", ChevronRight)}
    </nav>
  );
}
