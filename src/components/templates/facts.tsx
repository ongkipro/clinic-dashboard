// The facts of a record: label and value, in a card (DetailPage, FormSection stacked, SectionCard) or under a row of a worklist. No state.
import { cn } from "cn";
import type { ReactNode } from "react";

/** A row left out (false, null, "") draws nothing, so a page writes `may && ["Label", value]`. `className`: a row that a state of the page hides. */
export type Fact = readonly [label: string, value: ReactNode, className?: string];

/** Label and value. In a narrow box (a side card, a phone) the label is left and a short value right on one line, as in Volum; a value that
 *  does not fit beside its label stands under it. From 24rem two columns. */
export function Facts({ rows }: { rows: readonly (Fact | false | null | undefined | "")[] }) {
  return (
    <div className="@container min-w-0">
      <dl className="m-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 @[24rem]:items-baseline @[24rem]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
        {rows.map((r, i) => r && (
          <div key={i} className={cn("flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 @[24rem]:contents", r[2])}>
            <dt className="text-[var(--label-2)]">{r[0]}</dt>
            <dd className="m-0 min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{r[1]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
