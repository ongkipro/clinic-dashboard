// What the expenses of the period add up to, per branch where there are several: above the list, or beside it while none is open (ListRecord).
import type { ExpenseList } from "../../../../modules/expenses/expenses";
import type { Filters } from "./data";
import { day, rp } from "./labels";

export function BiayaTotal({ f, l }: { f: Filters; l: ExpenseList }) {
  const recorded = l.rows.filter((r) => r.state === "recorded");
  const total = recorded.reduce((s, r) => s + Number(r.amount), 0);
  const per = new Map<string, { name: string; amount: number }>();
  for (const r of recorded) per.set(r.branch.id, { name: r.branch.name, amount: (per.get(r.branch.id)?.amount ?? 0) + Number(r.amount) });
  return (
    <section aria-label="Total biaya periode" className="flex min-w-0 flex-wrap items-start justify-between gap-x-10 gap-y-4 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6">
      <div className="grid min-w-0 gap-1">
        <p className="m-0 text-sm font-medium">{`Total ${day(f.from)} – ${day(f.to)}`}</p>
        <p className="m-0 text-2xl font-bold leading-8 tracking-tight tabular-nums">{rp(total)}</p>
        <p className="m-0 text-xs text-muted-foreground">Biaya yang dibatalkan tidak dihitung.</p>
      </div>
      {l.role !== "manager" && per.size > 1 && (
        <ul aria-label="Total per cabang" className="m-0 grid min-w-0 max-w-md flex-[1_1_16rem] list-none gap-1.5 p-0">
          {[...per.entries()].map(([id, b]) => <li key={id} className="flex min-w-0 flex-wrap justify-between gap-x-4 text-sm tabular-nums"><span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{b.name}</span>{" "}<span className="ml-auto font-medium">{rp(b.amount)}</span></li>)}
        </ul>
      )}
    </section>
  );
}
