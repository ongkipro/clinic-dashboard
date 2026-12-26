// Pieces the role homes and Pasienku share on top of the dashboard kit: people rows inside a card, a short list of figures, and the
// wrapper that keeps an odd last KPI card from standing alone. Server-compatible, no data access.
import { cn } from "cn";
import Link from "next/link";
import { Fragment } from "react";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";

export { type CardRow, CardRows, Initials } from "../../../../components/dashboard/rows-card";

// The last card of an odd row takes two columns while the grid is narrower than its full width (KpiGrid cols 3 and 5), or at every width where
// the last row stays one short (`rest`: 7 cards in 2 and 4 columns, 11 in 2 and 3): no orphan card.
const FILL = { rest: "@min-[20em]:col-span-2", 3: "@min-[20em]:@max-[40em]:col-span-2", 5: "@min-[20em]:@max-[60em]:col-span-2", 10: "@min-[40em]:@max-[60em]:col-span-3" } as const;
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

// The figures a role works from (DECIDED-q-ux UX-7). One that only counts waiting work and is zero leaves the grid for a quiet line under it;
// it is a card again as soon as something waits. `idle` = its words in that line, given only while the figure is a real zero: a figure
// nobody could read has none, so it stays a card that says so.
export type WorkCard = React.ComponentProps<typeof KpiCard> & { idle?: string };
// The columns for any number of cards, and which way the last one fills its row where the number leaves a hole.
const SHAPE: Record<number, [React.ComponentProps<typeof KpiGrid>["cols"], (keyof typeof FILL)?]> = {
  1: [2, "rest"], 2: [2], 3: [3, 3], 4: [4], 5: [5, 5], 6: [3], 7: [4, "rest"], 8: [4], 9: [3, 3], 10: [5, 10], 11: [11, "rest"], 12: [11],
};
export function WorkGrid({ label, cards, none = "Tidak ada yang menunggu" }: { label: string; cards: readonly WorkCard[]; none?: string }) {
  const shown = cards.filter((c) => !c.idle);
  const idle = cards.filter((c) => c.idle);
  const [cols, fill] = SHAPE[shown.length] ?? [4];
  return (
    <div className="grid min-w-0 gap-3">
      {shown.length > 0 && (
        <KpiGrid label={label} cols={cols}>
          {shown.map((c, i) => (fill && i === shown.length - 1 ? <LastCard key={c.id} of={fill}><KpiCard {...c} /></LastCard> : <KpiCard key={c.id} {...c} />))}
        </KpiGrid>
      )}
      {idle.length > 0 && (
        <p data-slot="idle-figures" className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {/* A sentence: its links stand in the line; under a thumb and on a phone each is a target of its own. */}
          {`${none}: `}
          {idle.map((c, i) => (
            <Fragment key={c.id}>{i > 0 && ", "}{c.href ? <Link href={c.href} className="text-muted-foreground max-md:inline-flex max-md:min-h-[44px] max-md:min-w-[44px] max-md:items-center pointer-coarse:inline-flex pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px] pointer-coarse:items-center underline decoration-[var(--separator)] underline-offset-4 hover:text-foreground">{c.idle}</Link> : c.idle}</Fragment>
          ))}
          .
        </p>
      )}
    </div>
  );
}
