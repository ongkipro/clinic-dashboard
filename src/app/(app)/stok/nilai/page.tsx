// Nilai Stok (PR-46, PR-89; PLAN rank 26): stock value and expiry per branch and in total, for the roles that read stock value (DEC-073 (6)).
// The total comes from the reader, not from adding the rows. Value = the moving average cost the ledger uses.
import type { Metadata } from "next";
import { FileChartColumn, TriangleAlert } from "lucide-react";
import { Suspense } from "react";
import { DataTable, UntilTier } from "../../../../components/templates/data-table";
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import type { StockFigures } from "../../../../modules/inventory/alerts/alerts";
import { isTab, NotOkState, Section } from "../frame";
import { when } from "../labels";
import { loadOverview } from "../peringatan/data";
import { OpeningTotals } from "./opening";

export const metadata: Metadata = { title: "Nilai Stok" };
const TITLE = "Nilai Stok";
const num = new Intl.NumberFormat("id-ID");
const rp = (n: number) => `Rp${num.format(n)}`;
// A batch whose item has no purchase price is counted, never priced: a sum that misses some says so, one that misses all is not given.
const money = (value: number, batches: number, unpriced: number) =>
  unpriced === batches ? "nilai belum ada" : `${rp(value)}${unpriced ? `, ${num.format(unpriced)} batch belum ada harga` : ""}`;
const worth = (value: number, batches: number, unpriced: number) => (batches === 0 ? "Tidak ada" : `${num.format(batches)} batch, ${money(value, batches, unpriced)}`);

async function Body() {
  const x = await loadOverview();
  if (x.kind !== "ok") return <NotOkState d={x} title={TITLE} page="/stok/nilai" />;
  const { total: t, branches, as_of, role } = x.data;
  const row = (name: string, f: StockFigures) => ({
    name, value: rp(f.value), near: worth(f.near_value, f.near_batches, f.near_unpriced), expired: worth(f.expired_value, f.expired_batches, f.expired_unpriced),
    low: num.format(f.low), vials: num.format(f.vials), unpriced: num.format(f.unpriced_items),
  });
  const many = branches.length > 1;
  const note = `${branches.length ? `Batas peringatan kedaluwarsa: ${branches.map((b) => `${many ? `${b.name} ` : ""}${b.near_expiry_days} hari`).join(", ")}. ` : ""}Nilai batch adalah perkiraan: jumlah dikali harga beli rata-rata itemnya.`;
  return (
    <ListPage as="section" title={TITLE} subtitle={`Keadaan ${when(as_of)}. Nilai dihitung dari harga beli rata-rata.`} state={{ kind: "rows" }}
      secondary={[
        ...(isTab(role, "nilai-stok", "peringatan-stok") ? [] : [{ label: "Peringatan Stok", href: "/stok/peringatan", icon: <TriangleAlert /> }]),
        ...(role !== "admin_pusat" && role !== "manager" ? [{ label: "Laporan Stok", href: "/laporan/stok", icon: <FileChartColumn /> }] : []),
      ]}>
      <KpiRow items={[
        { label: many ? "Nilai stok semua cabang" : "Nilai stok", value: rp(t.value), basis: t.unpriced_items ? `${num.format(t.unpriced_items)} item belum ada harga beli, belum ikut dihitung` : "Semua item punya harga beli" },
        { label: "Mendekati kedaluwarsa", value: `${num.format(t.near_batches)} batch`, basis: t.near_batches ? money(t.near_value, t.near_batches, t.near_unpriced) : "Tidak ada", link: t.near_batches ? { label: "Lihat batchnya", href: "/stok/batch?tampil=segera" } : undefined },
        { label: "Sudah kedaluwarsa", value: `${num.format(t.expired_batches)} batch`, basis: t.expired_batches ? money(t.expired_value, t.expired_batches, t.expired_unpriced) : "Tidak ada", link: t.expired_batches ? { label: "Lihat batchnya", href: "/stok/batch?tampil=lewat" } : undefined },
        { label: "Item di bawah minimum", value: `${num.format(t.low)} item`, basis: t.vials > 0 ? `Ada juga ${num.format(t.vials)} vial terbuka lewat batas pakai` : "Batas minimum diatur di Master Item", link: t.low ? { label: "Lihat itemnya", href: "/stok/item?tampil=rendah" } : undefined },
      ]} />
      {!many ? <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{note}</p> : (
        <Section id="cabang" title="Per cabang" description={note}>
        <DataTable caption="Stok per cabang" from="64em" rowKey={(r) => r.name}
          columns={[
            { id: "name", label: "Cabang", cell: (r) => <>{r.name}<UntilTier at="t4">{`${r.vials} vial lewat batas pakai · ${r.unpriced} item tanpa harga beli`}</UntilTier></> },
            { id: "value", label: "Nilai stok", numeric: true, cell: (r) => r.value }, { id: "near", label: "Mendekati kedaluwarsa", numeric: true, cell: (r) => r.near },
            { id: "expired", label: "Sudah kedaluwarsa", numeric: true, cell: (r) => r.expired }, { id: "low", label: "Di bawah minimum", numeric: true, cell: (r) => r.low },
            { id: "vials", label: "Vial lewat batas pakai", numeric: true, at: "t4", cell: (r) => r.vials }, { id: "unpriced", label: "Item tanpa harga beli", numeric: true, at: "t4", cell: (r) => r.unpriced },
          ]}
          rows={[...branches.map((b) => row(b.name, b)), row("Semua cabang", t)]} />
        </Section>
      )}
    </ListPage>
  );
}

export default function NilaiPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body /></Suspense>
      <Suspense><OpeningTotals /></Suspense>
    </main>
  );
}
