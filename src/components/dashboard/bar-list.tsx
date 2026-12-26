// Labelled values with a bar in ONE hue, for a split of one total or a funnel (money per method, receivable aging, lead stages). The bar
// is decoration: the words and the value beside it carry the fact. A value that is not a number has no bar. The hit area of a linked row grows
// over its text and bar (36 px with a mouse, 44 px on touch), never the row itself: every bar stays right under its own words. In a wide
// card three or more items stand two beside each other (read by row), so a value never stands far from its label.
import { cn } from "cn";
import Link from "next/link";
import { SUBJECT_CLASS, type Subject } from "../../styles/subject";

export type BarItem = { key: string; label: string; value: string; amount: number | null; note?: string; href?: string };

// `aging`: the items are ordered from young to old; the one hue darkens with age (UX-20 section 4), beside the words.
const AGE = ["opacity-55", "opacity-70", "opacity-85"];

// `subject`: the colour of the figure that is split (kpi-icons.ts FIGURE_SUBJECT), so the bars wear what its card wears.
export function BarList({ label, items, aging, subject = "main" }: { label: string; items: readonly BarItem[]; aging?: boolean; subject?: Subject }) {
  const max = Math.max(0, ...items.map((i) => i.amount ?? 0));
  return (
    <ul aria-label={label} className={cn(SUBJECT_CLASS[subject], "m-0 grid min-w-0 list-none gap-3 p-0", items.length > 2 && "@min-[34em]:grid-cols-2 @min-[34em]:gap-x-8")}>
      {items.map((i, n) => {
        const line = "flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-sm";
        const text = <><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{i.label}</span><span className="tabular text-xs font-medium">{i.value}</span></>;
        return (
          <li key={i.key} data-bar={i.key} className="grid min-w-0 max-w-[35em] content-start gap-1.5">
            {i.href ? <Link href={i.href} className={cn(line, "relative min-h-0! text-primary no-underline after:absolute after:inset-x-0 after:-inset-y-2 after:content-[''] hover:underline max-md:after:-inset-y-3 pointer-coarse:after:-inset-y-3")}>{text}</Link> : <span className={cn(line, "text-foreground")}>{text}</span>}
            <span aria-hidden="true" className="figure-bar block h-2 overflow-hidden rounded-full bg-(--c-soft)">
              {max > 0 && (i.amount ?? 0) > 0 && <span className={cn("block h-full rounded-full bg-(--c)", aging && AGE[n])} style={{ width: `${Math.max(2, ((i.amount ?? 0) * 100) / max)}%` }} />}
            </span>
            {i.note && <span className="text-xs text-muted-foreground">{i.note}</span>}
          </li>
        );
      })}
    </ul>
  );
}
