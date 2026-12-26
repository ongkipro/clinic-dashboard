// Table inside a card, edge to edge as in Volum: aligned columns where a page used to repeat "Lead 1 · Booking 0" as prose. A real table from the given
// CONTAINER width; below it (a phone with many columns, or 200 % text) one block per row with the same values, never a sideways scroll.
import { cn } from "cn";
import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow as Tr } from "../ui/table";
import { CardNote, SectionCard, type SectionCardProps } from "./section-card";
import type { ChartSeries } from "./series";

// mark: the figure's own colour, a small square before the label, where the column is a figure that has one (series.ts)
export type TableColumn = { id: string; label: string; numeric?: boolean; mark?: ChartSeries["color"] };
export type TableRow = { key: string; href?: string; cells: Record<string, React.ReactNode> }; // href: the row's first cell is the link

// Static classes per threshold (Tailwind). 22em: up to 5 short number columns fit a phone; 24em: 6. 40em / 52em: money or long words.
const FROM = {
  "22em": { table: "@min-[22em]:block", list: "@min-[22em]:hidden" },
  "24em": { table: "@min-[24em]:block", list: "@min-[24em]:hidden" },
  "40em": { table: "@min-[40em]:block", list: "@min-[40em]:hidden" },
  "52em": { table: "@min-[52em]:block", list: "@min-[52em]:hidden" },
} as const;
export type TableFrom = keyof typeof FROM;

const rowLink = "-my-1 inline-flex min-h-8 items-center font-medium text-primary no-underline hover:underline max-md:my-0 max-md:min-h-[44px]";
// The row lines reach the card's edges; the first and last cells keep its padding (--card-pad, section-card.tsx).
const EDGE = "first:pl-[var(--card-pad,0px)] last:pr-[var(--card-pad,0px)]";
const GAP = "px-1.5 @min-[28em]:px-2";

const MARK = { 1: "bg-chart-1", 2: "bg-chart-2", 3: "bg-chart-3", 4: "bg-chart-4", earlier: "bg-support-mark" } as const;
const Mark = ({ of }: { of: TableColumn["mark"] }) => of && <span aria-hidden="true" className={cn("figure-mark mr-1.5 inline-block size-2 rounded-[3px]", MARK[of])} />;

type DataTableProps = { caption: string; columns: readonly [TableColumn, ...TableColumn[]]; rows: readonly TableRow[]; from: TableFrom; dense?: boolean }; // dense: 40 px rows, only where no row holds a link or button

export function DataTable({ caption, columns, rows, from, dense }: DataTableProps) {
  const [first, ...rest] = columns;
  const head = (r: TableRow) => (r.href ? <Link href={r.href} className={rowLink}>{r.cells[first.id]}</Link> : r.cells[first.id]);
  return (
    <div className="group/table @container mx-[calc(-1*var(--card-pad,0px))] min-w-0">
      {/* the last thing in its card: the last row ends at the card's lower edge */}
      <div className={cn("hidden min-w-0 overflow-hidden group-last/table:mb-[calc(-1*var(--card-pad,0px))] group-last/table:rounded-b-[calc(var(--radius-group)-1px)]", FROM[from].table)}>
        <Table>
          <caption className="sr-only">{caption}</caption>
          <TableHeader className="bg-transparent">
            <Tr className="hover:bg-transparent">{/* 12 px heads: five or six short columns fit a phone */}
              {columns.map((c) => <TableHead key={c.id} scope="col" className={cn("whitespace-normal py-2", GAP, columns.length > 5 ? "@max-[28em]:text-xs" : columns.length > 4 && "@max-[25em]:text-xs", EDGE, c.numeric && "text-right")}><Mark of={c.mark} />{c.label}</TableHead>)}
            </Tr>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <Tr key={r.key} data-row={r.key}>
                <th scope="row" className={cn("py-2 text-left align-middle text-sm font-medium text-foreground", GAP, EDGE)}>{head(r)}</th>
                {rest.map((c) => <TableCell key={c.id} className={cn(GAP, dense && "h-10", EDGE, c.numeric && "tabular text-right")}>{r.cells[c.id]}</TableCell>)}
              </Tr>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul aria-label={caption} className={cn("m-0 grid list-none divide-y divide-border px-[var(--card-pad,0px)]", FROM[from].list)}>
        {rows.map((r) => (
          <li key={r.key} data-row={r.key} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{head(r)}</div>
            <dl className="m-0 grid gap-y-0.5">
              {rest.map((c) => (
                <div key={c.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="min-w-0 text-xs text-muted-foreground"><Mark of={c.mark} />{c.label}</dt>
                  <dd className={cn("m-0 min-w-0 text-right text-sm [overflow-wrap:anywhere]", c.numeric && "tabular")}>{r.cells[c.id]}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TableCard({ caption, columns, rows, from, dense, empty, children, ...card }: Omit<SectionCardProps, "children"> & DataTableProps & {
  empty: string;
  children?: React.ReactNode; // a note or total under the table
}) {
  return (
    <SectionCard {...card}>
      {rows.length === 0 ? <CardNote>{empty}</CardNote> : <DataTable caption={caption} columns={columns} rows={rows} from={from} dense={dense} />}
      {children}
    </SectionCard>
  );
}
