// Rows and cards many pages repeat: TableOrRows (a table where there is room, else compact rows), LinkCards (an overview of pages, such as
// Laporan), WorkRow (one item of a worklist, with its next step), PaneList (a short list with a current place) and RowMenu (the "..." of a row). Server components; the menu's items come from the page.
import { cn } from "cn";
import { ChevronRight, Ellipsis } from "lucide-react";
import Link from "next/link";
import { subjectOf } from "../shell/nav";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tile } from "../ui/tile";
import { type DataColumn, DataTable, FROM, fromFor, type RowMark, type TableFrom } from "./data-table";
import { HeaderAnchor, type HeaderLink } from "./header-menu";
import { ItemCell, PersonCell } from "./person";
import { RowList } from "./templates";
import { PICKED } from "./tiers";
import { whole } from "./whole";
import { WorkedItem, WorkedStep } from "./worked-row";

export type LinkCard = { href: string; title: string; note?: string; icon: React.ReactElement };

/** One to four across by the tier of the page, never more than there are cards: a few fill the row (ADAPTIVE.md 14). The plate wears the colour of the area the card opens. */
export function LinkCards({ label, items }: { label: string; items: readonly LinkCard[] }) {
  return (
    <ul aria-label={label} className={cn("m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-3 p-0 @t2/page:gap-4", items.length > 1 && "@t2/page:grid-cols-2", items.length > 2 && "@t3/page:grid-cols-3", items.length > 3 && "@t5/page:grid-cols-4")}>
      {items.map((x) => (
        <li key={x.href} className="min-w-0">
          <Link
            href={x.href}
            className="flex h-full min-h-[var(--target)] min-w-0 items-center gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 text-foreground no-underline transition-colors duration-[var(--dur-press)] hover:bg-accent active:bg-pressed active:duration-0"
          >
            <Tile icon={x.icon} subject={subjectOf(x.href)} />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-sm font-medium [overflow-wrap:anywhere]">{x.title}</span>
              {x.note && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{x.note}</span>}
            </span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const STRETCH = "@container/row relative gap-1 py-2.5 has-[[data-stretch]:hover]:bg-accent [&_[data-stretch]]:after:absolute [&_[data-stretch]]:after:inset-0 [&_[data-stretch]]:after:content-[''] [&_:is(a,button:not([data-stretch]))]:relative [&_:is(a,button:not([data-stretch]))]:z-[1]";

/** One row of a worklist, inside a RowList: who or what at the left; at the right the useful next step (`next`, an outline small button) and
 *  closing or cancelling (`more`, a RowMenu or a ghost button). The buttons go under the text where the row is narrow. `work`: the row's id on a
 *  board of WorkedRows (worked-row.tsx), where the result of the step stands in the step's place. `ownStep`: `more` holds the
 *  WorkedStep itself (Antrean: the button is part of a form with the room), so the row draws no second result. */
export function WorkRow({ id, here = false, mark, work, ownStep = false, name, href, person = false, staffId, picture, role, lead, badge, detail, cells, mid, next, more, children }: {
  id?: string; // a link to this one row (#id)
  here?: boolean; // the page was opened for this row: it is marked
  mark?: RowMark; // as the `mark` of the table beside it
  work?: string;
  ownStep?: boolean;
  name: React.ReactNode; // words, or an <Address> that breaks at its dots
  href?: string;
  person?: boolean; // the name is a person's (a string): initials avatar
  staffId?: string | null; // of a staff member: the photo over the initials
  picture?: string | null; // a product: its photo, or (null) the neutral box
  role?: string; // the role the row shows, so the name's own "(Dokter)" is not drawn
  lead?: React.ReactNode; // before the name: a time, a queue number
  badge?: React.ReactNode;
  detail?: React.ReactNode; // one muted line of text; it is part of the link
  // From t4 these stand in columns between the name and the buttons, at the same place in every row. Until then they are words of `detail`,
  // each in an <UntilTier at="t4"> there. Every row of a list has the same number of them.
  cells?: readonly React.ReactNode[];
  // The short visit track (visit-track/visit-line.tsx) between the name and the buttons, at one place in every row; on the next line where the row is
  // narrow, with the buttons at its end. Its button covers the row, so a press anywhere but on a link or a button opens what stands in `children`.
  mid?: React.ReactNode;
  next?: React.ReactNode;
  more?: React.ReactNode;
  children?: React.ReactNode; // under the line: a VisitTrack, a note
}) {
  // data-work: RowList ends a list of these rows where name and button still read as one line
  const box = { ...mark, "data-work": children ? "track" : "line", className: cn("grid min-w-0 px-[16px]", mid ? STRETCH : "gap-2 py-3", id && "scroll-mt-24", here && "bg-tint-select", PICKED) };
  const body = (
    <>
      <div className={cn("flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2", mid && "@[46rem]/row:grid @[46rem]/row:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_12rem]", cells && ["@t4/page:grid", next || more ? "@t4/page:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_21em] @t5/page:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_23em]" : "@t4/page:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"])}>
        <div className={cn("flex min-w-0 flex-[1_1_16rem] flex-wrap items-center gap-x-3 gap-y-1", mid && "basis-full")}>
          {lead && <span className="tabular min-w-0 max-w-full text-sm font-medium text-foreground">{whole(lead)}</span>}
          {/* 9rem: with large text the time goes above the name, so a word or badge never breaks in two */}
          <div className="min-w-0 flex-[1_1_9rem] rounded-sm" {...(work && { "data-work-name": "", tabIndex: -1 })}>
            {person && typeof name === "string" ? <PersonCell name={name} staffId={staffId} role={role} href={href} detail={detail} badge={badge} /> : <ItemCell name={name} picture={picture} href={href} code={detail} badge={badge} />}
          </div>
        </div>
        {cells && <div className="hidden min-w-0 auto-cols-fr grid-flow-col items-center gap-x-4 text-sm text-foreground [overflow-wrap:break-word] @t4/page:grid">{cells.map((c, i) => <div key={i} className="min-w-0">{whole(c)}</div>)}</div>}
        {mid && <div className="min-w-0 flex-[1_1_12rem]">{mid}</div>}
        {(next || more) && <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 print:hidden">{work && !ownStep ? <WorkedStep>{next}</WorkedStep> : next}{more}</div>}
      </div>
      {children}
    </>
  );
  return work ? <WorkedItem id={work} {...box}>{body}</WorkedItem> : <li id={id} {...box}>{body}</li>;
}

export type PaneItem = { key: string; href: string; title: string; note?: string; badge?: React.ReactNode; current?: boolean };

/** A short list of places to go, one of them the current one (the kinds of request with their counts). Never prefetched. */
export function PaneList({ label, items }: { label: string; items: readonly PaneItem[] }) {
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] content-start divide-y divide-border p-0 @min-[40em]:grid-cols-3 @min-[40em]:gap-3 @min-[40em]:divide-y-0">
      {items.map((x) => (
        <li key={x.key} className="min-w-0 py-1 @min-[40em]:grid @min-[40em]:rounded-lg @min-[40em]:border @min-[40em]:border-border @min-[40em]:p-1">
          <Link href={x.href} prefetch={false} aria-current={x.current ? "page" : undefined}
            className={cn("grid min-h-[var(--target)] min-w-0 content-center gap-1 rounded-md px-2 py-2.5 text-foreground no-underline transition-colors duration-[var(--dur-press)] active:bg-pressed active:duration-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring forced-colors:aria-[current]:outline-2", x.current ? "bg-tint-select" : "hover:bg-accent")}>
            <span className="text-sm font-medium [overflow-wrap:anywhere]">{x.title}</span>
            {x.note && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{x.note}</span>}
            {x.badge && <span className="flex min-w-0 flex-wrap gap-1.5">{x.badge}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The "..." of a row. `links` for pages to open; `children` are DropdownMenuItems of a client component, for actions. */
export function RowMenu({ label, links = [], children }: { label: string; links?: readonly HeaderLink[]; children?: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label}><Ellipsis aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40 max-w-[min(20rem,calc(100vw-2rem))]">
        {links.map((l) => <DropdownMenuItem key={l.href} asChild><HeaderAnchor link={l} className="no-underline" /></DropdownMenuItem>)}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A table where its own container is wide enough, `row` in a RowList below that: from the width of `fromFor` (data-table.tsx),
 *  `wide` 64em for a table with a column per branch; `from` names another width. `mark`: data-* of the table's row; a WorkRow has its own. */
export function TableOrRows<R>({ label, columns, rows, rowKey, mark, row, wide, from = wide ? "64em" : fromFor(columns) }: {
  label: string; columns: [DataColumn<R>, ...DataColumn<R>[]]; rows: R[]; rowKey: (r: R) => string; mark?: (r: R) => RowMark; row: (r: R) => React.ReactNode; wide?: boolean; from?: TableFrom;
}) {
  return (
    <div data-rows="" className="@container min-w-0">
      <div className={cn("hidden min-w-0", FROM[from].table)}><DataTable caption={label} columns={columns} rows={rows} rowKey={rowKey} mark={mark} from={from} /></div>
      <div className={cn("min-w-0", FROM[from].list)}><RowList label={label}>{rows.map(row)}</RowList></div>
    </div>
  );
}
