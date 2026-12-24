// Total stok awal per cabang (STOCK-30): the owner and the accountant check it against the count on the opening day. For the owner also the
// costly items without a mark (STOCK-12).
import { DataTable } from "../../../../components/templates/data-table";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadOpening } from "../data";
import { Section, Two } from "../frame";
import { CostlyUnmarked } from "../opname/due";
import { date } from "../labels";

const num = new Intl.NumberFormat("id-ID");

export async function OpeningTotals() {
  const d = await loadOpening();
  if (d.kind !== "ok") return null;
  return (
    <>
    {d.totals.length > 0 && <Section id="stok-awal" title="Stok awal" description="Cocokkan totalnya dengan hasil hitung saat klinik mulai memakai sistem. Stok awal dapat diisi selama 30 hari sejak isian pertama.">
      <DataTable caption="Stok awal per cabang" rows={d.totals} rowKey={(t) => t.branch_id} columns={[
        { id: "cabang", label: "Cabang", cell: (t) => t.name },
        { id: "nilai", label: "Total nilai", numeric: true, cell: (t) => <Two a={`Rp${num.format(t.value)}`} b={t.uncosted ? `${num.format(t.uncosted)} batch tanpa harga` : null} /> },
        { id: "isi", label: "Isi", numeric: true, cell: (t) => `${num.format(t.items)} item, ${num.format(t.batches)} batch` },
        { id: "masa", label: "Masa pengisian", cell: (t) => (t.closed ? <StatusBadge tone="neutral">{`Ditutup sejak ${date(t.closes_on)}`}</StatusBadge> : <StatusBadge tone="warning">{`Terbuka, sampai ${date(t.closes_on)}`}</StatusBadge>) },
      ]} />
    </Section>}
    {d.costly && <CostlyUnmarked from={d.costly.from_rupiah} items={d.costly.items} canMark={false} />}
    </>
  );
}
