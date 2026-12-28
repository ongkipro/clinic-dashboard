// A bill as in Volum's order page: the items at the left, the total and the payment in a column at the right (22em from t3, 25em from t4),
// `rest` under the items and from t5 in a column of its own between the items and the payment.
// `pay`: a payment sheet stands in the side, so it gets more room (AU-money-5).
// `wide` is for a `rest` with a table of its own: under the items below t5, beside a side that may be longer than they are, and from t5 the widest of the three.
// NoneYet: "nothing here" inside a card, without a second box in the box.
// Where there is one column the payment comes right after the items, before `rest`; on an upright tablet its cards stand in pairs. No state and no "use client": pages and forms use it.
import { cn } from "cn";
import { SIDE_PAIRS } from "../../../components/templates/tiers";
import { EmptyState } from "../../../components/ui/states";

export function Split({ children, side, rest, wide, pay }: { pay?: boolean; children: React.ReactNode; side?: React.ReactNode; rest?: React.ReactNode; wide?: boolean }) {
  const column = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4";
  return (
    <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4",
      side && (pay ? "@t3/page:grid-cols-[minmax(0,1fr)_27em] @t4/page:grid-cols-[minmax(0,1fr)_32em]" : "@t3/page:grid-cols-[minmax(0,1fr)_22em] @t4/page:grid-cols-[minmax(0,1fr)_25em]"),
      side && rest && !wide && "@t3/page:grid-rows-[auto_1fr] @t5/page:grid-rows-1 @t5/page:has-[>[data-slot=rest]:not(:empty)]:grid-cols-[minmax(0,1.6fr)_minmax(28em,1fr)_minmax(28em,1fr)]",
      side && rest && !wide && pay && "@t5/page:has-[>[data-slot=rest]:not(:empty)]:grid-cols-[minmax(0,1.4fr)_minmax(28em,1fr)_minmax(32em,1fr)]",
      side && wide && "@t3/page:grid-rows-[auto_1fr] @t5/page:grid-rows-1 @t5/page:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_22em]",
      !side && wide && "@t5/page:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]",
      !side && rest && !wide && "@t5/page:has-[>[data-slot=rest]:not(:empty)]:grid-cols-[minmax(0,1.6fr)_minmax(28em,1fr)]")}>
      <div className={column}>{children}</div>
      {side && <div className={cn(column, SIDE_PAIRS, "@t3/page:col-start-[-2] @t3/page:row-start-1", rest && "@t3/page:row-span-2 @t5/page:row-span-1")}>{side}</div>}
      {rest && <div data-slot="rest" className={cn(column, "empty:hidden", "@t3/page:col-start-1", "@t5/page:col-start-2 @t5/page:row-start-1")}>{rest}</div>}
    </div>
  );
}

export const NoneYet = ({ message }: { message: string }) => <div className="min-w-0 [&>[role=status]]:border-0 [&>[role=status]]:py-6"><EmptyState message={message} /></div>;
