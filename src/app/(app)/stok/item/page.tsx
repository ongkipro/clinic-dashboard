// Stok ▸ Item (UX-11, 19 §2.9 Master Item): the items at a branch with total and fit quantity, the min/target level
// and low, near-expiry and unfit flags. "Tambah Item" is the prominent action for item writers.
import type { Metadata } from "next";
import { Suspense } from "react";
import { Plus, ClipboardList, Upload } from "lucide-react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import { ItemCell } from "../../../../components/templates/person";
import { Pager, pageOf, UntilTier } from "../../../../components/templates/data-table";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage, Row } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadItems } from "../data";
import { branchQ, NotOkState, otherPages, shownBranch } from "../frame";
import { KIND_LABEL, ORDERERS, qty } from "../labels";

export const metadata: Metadata = { title: "Master Item · Stok" };

type Item = Awaited<ReturnType<typeof loadItems>> extends infer D ? (D extends { items: (infer I)[] } ? I : never) : never;
// Audit V5 P1: an active item with nothing fit to use is "Habis" and needs attention even without a minimum.
const out = (i: Item) => i.active && i.fit_quantity === 0;
const FILTERS = [
  { key: "", label: "Semua", has: () => true },
  { key: "rendah", label: "Di bawah minimum", has: (i: Item) => i.low && i.active }, // as Nilai Stok and Peringatan Stok count it
  { key: "perhatian", label: "Perlu perhatian", has: (i: Item) => i.near_expiry > 0 || i.unfit > 0 || out(i) },
  // the way in from a fridge that was too warm (Logbook, Suhu)
  { key: "dingin", label: "Disimpan dingin atau sejuk", has: (i: Item) => i.storage !== "ruang" && i.quantity > 0 },
];
const Flags = ({ i }: { i: Item }) => (
  <span className="flex min-w-0 flex-wrap gap-1">
    {!i.active && <StatusBadge tone="locked">Nonaktif</StatusBadge>}
    {out(i) ? <StatusBadge tone="danger">Habis</StatusBadge> : i.low && <StatusBadge tone="warning">Rendah</StatusBadge>}
    {i.unfit > 0 && <StatusBadge tone="danger">Ada yang tidak layak</StatusBadge>}
    {i.near_expiry > 0 && <StatusBadge tone="warning">Hampir kedaluwarsa</StatusBadge>}
  </span>
);
const flagged = (i: Item) => !i.active || out(i) || i.low || i.unfit > 0 || i.near_expiry > 0;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadItems(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Master Item" page="/stok/item" art />;
  const filter = FILTERS.find((f) => f.key === q.tampil) ?? FILTERS[0];
  // NAV-4 search (audit E2-14): name or code, case-insensitive, server-side; the flag filter and branch are kept.
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const found = d.items.filter((i) => !cari || `${i.name} ${i.code} ${d.codes[i.id] ?? ""}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id")));
  const rows = found.filter(filter.has);
  const branch = shownBranch(d);
  const page = pageOf(rows, q.hal);
  const at = (tampil: string, cari: string) => branchHref("/stok/item", branch, { tampil, cari });
  const href = (i: Item) => `/stok/item/${i.id}${branchQ(d.stock.role, i.branch.id)}`;
  const where = (i: Item) => (i.nowhere ? "Belum ada stok" : i.branch.name);
  return (
    <ListPage noun="item" as="section" title="Master Item" subtitle={`Barang dan bahan di ${d.all ? "semua cabang" : "cabang ini"}, dengan sisa dan batas minimumnya.`}
      // Di bawah minimum: the next step is to order
      primaryAction={filter.key === "rendah" && d.items.some((i) => i.low && i.active) && ORDERERS.has(d.stock.role) ? { label: "Buat PO", href: branchHref("/pembelian/po/baru", branch, { dari: "menipis" }), icon: <ClipboardList /> }
        : d.stock.can_edit_items ? { label: "Tambah Item", href: "/stok/item/baru", icon: <Plus /> } : undefined}
      // GAP-07: opening stock from a spreadsheet (the stock receivers).
      {...otherPages(d.stock.role, "item", branch, d.stock.can_receive && ["pharmacist", "purchasing"].includes(d.stock.role) ? [{ label: "Impor Stok Awal", href: "/stok/impor", icon: <Upload /> }] : [])}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.stock.branches} active={d.all ? "" : d.branch.id} path="/stok/item" keep={{ tampil: filter.key, cari }} />}
      search={d.items.length > 0 ? { name: "cari", label: "Cari nama, kode, atau barcode", value: cari || undefined, action: "/stok/item",
        keep: { ...(filter.key ? { tampil: filter.key } : {}), ...(branch ? { cabang: branch } : {}) } } : undefined}
      filters={d.items.length > 0 ? FILTERS.map((f) => ({ label: f.label, href: at(f.key, cari), active: f === filter, count: found.filter(f.has).length })) : undefined}
      state={d.items.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: d.stock.can_edit_items ? "Belum ada item di Master Item. Tambahkan dari katalog bahan atau produk." : "Belum ada item di Master Item." }
        : rows.length > 0 ? { kind: "rows" }
        : cari ? { kind: "filtered-empty", message: `Tidak ada item yang cocok dengan "${cari}".`, clearHref: at(filter.key, "") }
          : { kind: "filtered-empty", message: "Tidak ada item dengan tanda ini.", clearHref: at("", "") }}>
      <TableOrRows label="Item stok" from="40em" rows={page.rows} rowKey={(i) => `${i.id}:${i.branch.id}`}
        columns={[
          { id: "item", label: "Item", cell: (i) => <ItemCell href={href(i)} name={i.name} picture={d.photos[i.id] ?? null} code={`${KIND_LABEL[i.kind]} · ${i.code}`} /> },
          ...(d.all ? [{ id: "cabang", label: "Cabang", cell: where }] : []),
          { id: "status", label: "Tanda", cell: (i) => (flagged(i) ? <Flags i={i} /> : "Tidak ada"), off: (i) => !flagged(i) },
          { id: "layak", label: "Layak pakai", numeric: true, cell: (i) => <><span className="whitespace-nowrap">{qty(i.fit_quantity, i.unit)}</span>{i.quantity !== i.fit_quantity && <UntilTier at="t3">{`dari ${qty(i.quantity, i.unit)}`}</UntilTier>}</> },
          { id: "total", label: "Total", numeric: true, at: "t3", cell: (i) => qty(i.quantity, i.unit) },
          { id: "min", label: "Minimum", numeric: true, cell: (i) => (i.min_qty === null ? "Belum diatur" : qty(i.min_qty, i.unit)), off: (i) => i.min_qty === null },
        ]}
        row={(i) => <Row key={`${i.id}:${i.branch.id}`} href={href(i)} title={i.name} picture={d.photos[i.id] ?? null} badge={flagged(i) && <Flags i={i} />}
          subtitle={`${d.all ? `${where(i)} · ` : ""}Layak pakai ${qty(i.fit_quantity, i.unit)} · Total ${qty(i.quantity, i.unit)}${i.min_qty !== null ? ` · Minimum ${qty(i.min_qty, i.unit)}` : ""}`} />} />
      <Pager text={page.text} pages={{ current: page.current, count: page.count, href: (hal) => branchHref("/stok/item", branch, { tampil: filter.key, cari, hal: String(hal) }) }} />
    </ListPage>
  );
}

export default function ItemPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
