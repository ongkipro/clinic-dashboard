// Pieces the role homes and Pasienku share on top of the dashboard kit: people rows inside a card, a short list of figures, and the
// wrapper that keeps an odd last KPI card from standing alone. Server-compatible, no data access.
import { cn } from "cn";

export { type CardRow, CardRows, Initials } from "../../../../components/dashboard/rows-card";

// The last card of an odd row takes two columns while the grid is narrower than its full width (KpiGrid cols 3 and 5), or at every width where
// the last row stays one short (`rest`: 7 cards in 2 and 4 columns, 11 in 2 and 3): no orphan card.
const FILL = { rest: "@min-[20em]:col-span-2", 3: "@min-[20em]:@max-[40em]:col-span-2", 5: "@min-[20em]:@max-[60em]:col-span-2" } as const;
export function LastCard({ of, children }: { of: keyof typeof FILL; children: React.ReactNode }) {
  return <div className={cn("grid min-w-0", FILL[of])}>{children}</div>;
}

// Two or three figures of one subject inside a card: name and value on one line, the basis under them.
export function Facts({ items }: { items: readonly { label: string; value: string; note?: string }[] }) {
  return (
    <dl className="m-0 grid min-w-0 divide-y divide-border">
      {items.map((i) => (
        <div key={i.label} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 py-2.5 first:pt-0 last:pb-0">
          <dt className="min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">{i.label}</dt>
          <dd className="tabular m-0 text-sm font-semibold text-foreground">{i.value}</dd>
          {i.note && <dd className="m-0 basis-full text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{i.note}</dd>}
        </div>
      ))}
    </dl>
  );
}
