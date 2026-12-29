// One table with its name, as one card: the heading stands inside it, as in every other card, and the table runs to the card's edges (it draws no
// box of its own in here). What is no table (a note, a pager, an empty line) keeps the card's padding. A heading over SEVERAL cards stays on the ground.
import { cn } from "cn";
import { useId } from "react";

// Whatever a DataTable, a TableOrRows or an own table marks with data-rows runs edge to edge.
const FLUSH = "[&_[data-slot=table-box]]:rounded-none [&_[data-slot=table-box]]:border-0 [&_[data-slot=table-box]]:-outline-offset-2 [&_ul[data-slot=row-list]]:rounded-none [&_ul[data-slot=row-list]]:border-0 [&>[data-rows]_[role=group]]:px-[16px] [&>[data-rows]_[role=group]]:pt-2 [&_[data-slot=table-box]_tr>:first-child]:pl-[16px] [&_[data-slot=table-box]_tr>:last-child]:pr-[16px]"; // the first and last words stand under the heading
const PADDED = "[&>:not([data-rows])]:mx-[16px] [&>details>:not(summary)]:-mx-[16px] [&>:not([data-rows]):first-child]:mt-4 [&>:not([data-rows]):last-child]:mb-4";

export function TablePart({ id, title, description, action, heading: H = "h2", className, children }: {
  id?: string; title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode; heading?: "h2" | "h3"; className?: string; children: React.ReactNode;
}) {
  const own = useId();
  const head = id ?? own;
  return (
    <section aria-labelledby={head} data-slot="table-part" className={cn("grid min-w-0 scroll-mt-20 grid-cols-[minmax(0,1fr)] content-start overflow-clip rounded-[var(--radius-group)] border border-border bg-card", className)}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-[16px] py-4">
        <div className="grid min-w-0 flex-[1_1_12em] gap-0.5">
          <H id={head} className="m-0 scroll-mt-24 text-base font-semibold leading-6 text-foreground [overflow-wrap:anywhere]">{title}</H>
          {description && <p className="m-0 max-w-[80ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}
        </div>
        {action}
      </div>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3", FLUSH, PADDED)}>{children}</div>
    </section>
  );
}
