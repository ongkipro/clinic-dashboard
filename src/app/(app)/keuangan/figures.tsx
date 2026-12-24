// The figure cards at the head of a ledger page (Kewajiban, Buku Besar, Mutasi, Pajak, Atribusi): the dashboards' KpiCard, so a figure looks
// the same everywhere and the values of one row share one line. On a phone the last card of an odd number fills its row.
import { KpiCard, KpiGrid } from "../../../components/dashboard/kpi-card";

export type Figure = { id: string; label: string; value: string; note: string }; // id: the KPI's own where there is one (its icon, kpi-icons.ts)

export function Figures({ items }: { items: Figure[] }) {
  const cols = Math.min(4, Math.max(2, items.length)) as 2 | 3 | 4;
  return (
    <div className="@container min-w-0">
      <KpiGrid label="Angka utama" cols={cols}>
        {items.map((f, i) => <div key={f.id} className={i === items.length - 1 && i % 2 === 0 ? "min-w-0 @max-[40em]:col-span-full" : "min-w-0"}><KpiCard {...f} /></div>)}
      </KpiGrid>
    </div>
  );
}
