// Perlu dihitung (STOCK-11) and the costly items without a mark (STOCK-12): reminders, they stop nothing.
import { CardNote } from "../../../../components/dashboard/section-card";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CostlyItem, DueItem } from "../../../../modules/inventory/counts/counts";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { Section, Two } from "../frame";
import { dayOf, DUE_LABEL } from "../labels";
import { StartDueForm } from "./start-due";

const SHOWN = 20;
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(n)}`;

// The oldest batch decides what is late: an item counted after its due day still has a batch that was left out.
export function DueCounts({ due, ctx }: { due: readonly DueItem[]; ctx: RenderedContext }) {
  const now = due.filter((d) => d.days_late >= 0);
  return (
    <Section id="jadwal" title={`Perlu dihitung (${now.length})`} description="Vial terbuka dan toksin dihitung setiap hari, yang lain sesuai jadwal di Pengaturan.">
          <DataTable caption="Perlu dihitung" rows={now.slice(0, SHOWN)} rowKey={(d) => d.item_id} columns={[
            { id: "item", label: "Item", cell: (d) => <ItemCell href={`/stok/item/${d.item_id}`} name={d.name} /> },
            { id: "jadwal", label: "Jadwal", cell: (d) => <Two a={DUE_LABEL.every[d.every]} b={DUE_LABEL.why[d.why]} /> },
            { id: "terakhir", label: "Terakhir dihitung", cell: (d) => (!d.last_counted ? "Belum pernah" : d.last_counted.slice(0, 10) >= d.due_on ? <Two a={dayOf(d.last_counted)} b="Ada batch yang belum ikut dihitung" /> : dayOf(d.last_counted)), off: (d) => !d.last_counted },
            { id: "status", label: "Status", cell: (d) => (d.days_late > 0 ? <StatusBadge tone="danger">{`Terlambat ${d.days_late} hari`}</StatusBadge> : <StatusBadge tone="warning">Hari ini</StatusBadge>) },
          ]} />
          {now.length > SHOWN && <CardNote>{`Ditampilkan ${SHOWN} yang paling lama dari ${now.length} item.`}</CardNote>}
          <StartDueForm ctx={ctx} items={now.slice(0, SHOWN).map((d) => d.item_id)} />
    </Section>
  );
}

export function CostlyUnmarked({ from, items, canMark = true }: { from: number; items: readonly CostlyItem[]; canMark?: boolean }) {
  if (items.length === 0) return null;
  return (
    <Section id="mahal" title={`Belum ditandai (${items.length})`} description={`Item seharga ${rp(from)} atau lebih per kemasan tanpa tanda nilai tinggi atau toksin. ${canMark ? "Periksa, lalu tandai di Data Item bila perlu." : "Minta apoteker memeriksa dan menandainya bila perlu."}`}>
      <DataTable caption="Item mahal belum ditandai" from="32em" rows={items.slice(0, SHOWN)} rowKey={(i) => i.item_id} columns={[
        { id: "item", label: "Item", cell: (i) => <ItemCell href={`/stok/item/${i.item_id}${canMark ? "#data" : ""}`} name={i.name} /> },
        { id: "harga", label: "Harga per kemasan", numeric: true, cell: (i) => rp(i.cost) },
      ]} />
      {items.length > SHOWN && <CardNote>{`Ditampilkan ${SHOWN} dari ${items.length} item.`}</CardNote>}
    </Section>
  );
}
