// Gudang & Depot (19 §2.9, UX-11 ▸ Depot, PR-89, T-061; HYG-NAV-2): the depots of one branch (gudang, ruang tindakan, apotek) with the
// stock each holds per batch (expiry, quantity; what may not be used first, then by date), found by name or batch number (?cari=); for pharmacist and purchasing Tambah Depot and Pindah Stok in the header, in a sheet.
// Inter-branch transfers stay in Pembelian ▸ Transfer. No money (cost readers see values in Stok ▸ Item).
import type { Metadata } from "next";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect, branchHref } from "../../../../components/shell/branch-select";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SECTION_H2 } from "../../../../components/ui/form-styles";
import { ROOM_STOCK } from "../../ruang/stok/link";
import { branchQ, muted, NotOkState, otherPages } from "../frame";
import { date, nearTone, UNFIT_LABEL } from "../labels";
import { loadDepots } from "./data";
import { EditDepot, MoveForm, NewDepot } from "./forms";
import { fitHoldings, inOrder, KIND_LABEL, summary } from "./model";

export const metadata: Metadata = { title: "Gudang & Depot · Stok" };
const qf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadDepots(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Gudang & Depot" page="/stok/depot" art />;
  const active = d.details;
  const batches = active.flatMap((x) => fitHoldings(x.holdings).map((h) => ({ depotId: x.id, batchId: h.batch_id, label: `${h.name} · ${h.batch_no} · sisa ${qf.format(h.quantity)} ${h.unit}` })));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const move = d.write && active.length >= 2;
  type Held = ReturnType<typeof inOrder>[number];
  const FILTERS = [
    { key: "", label: "Semua", has: () => true },
    { key: "tidak-layak", label: "Tidak layak pakai", has: (h: Held) => !!h.unfit },
    { key: "segera", label: "Segera kedaluwarsa", has: (h: Held) => !h.unfit && h.near !== null },
  ];
  const filter = FILTERS.find((f) => f.key === q.tampil) ?? FILTERS[0];
  const all = active.flatMap((x) => inOrder(x.holdings, today, d.stock.near_expiry_days));
  const shown = typeof q.cabang === "string" ? d.branch.id : "";
  return (
    <ListPage pair as="section" title="Gudang & Depot" subtitle="Tempat menyimpan stok di cabang ini, dan isinya." {...otherPages(d.role, "depot", d.branch.id, ["pharmacist", "manager"].includes(d.role) ? [ROOM_STOCK] : [])}
      actionSlot={d.write && (
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <NewDepot ctx={d.ctx} branch={d.branch.id} prominent={!move} rooms={d.rooms} />
          {move && <MoveForm ctx={d.ctx} depots={active.map((x) => ({ id: x.id, name: x.name }))} batches={batches} />}
        </div>
      )}
      branch={<BranchSelect ctx={d.ctx} branches={d.stock.branches} active={d.branch.id} path="/stok/depot" keep={{ cari, tampil: filter.key }} />}
      filters={all.length > 0 ? FILTERS.map((f) => ({ label: f.label, href: branchHref("/stok/depot", shown, { cari, tampil: f.key }), active: f === filter, count: all.filter(f.has).length })) : undefined}
      search={active.some((x) => x.holdings.length > 0) ? { name: "cari", label: "Cari item atau nomor batch", value: cari || undefined, action: "/stok/depot", keep: { ...(shown && { cabang: shown }), ...(filter.key && { tampil: filter.key }) } } : undefined}
      state={d.depots.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: d.write ? "Belum ada depot. Tambahkan gudang dulu." : "Belum ada depot di cabang ini." } : { kind: "rows" }}>
      {d.depots.map((row) => {
        const det = active.find((x) => x.id === row.id);
        const sm = det ? summary(det.holdings) : null;
        const held = inOrder(det?.holdings ?? [], today, d.stock.near_expiry_days);
        const rows = held.filter(filter.has).filter((h) => !cari || `${h.name} ${h.batch_no}`.toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id")));
        return (
          <section key={row.id} data-depot={row.id} aria-labelledby={`depot-${row.id}`} className="grid min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[1180px]:p-[24px]">
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="grid min-w-0 flex-[1_1_12rem] gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 id={`depot-${row.id}`} className={`${SECTION_H2} [overflow-wrap:anywhere]`}>{row.name}</h2>
                  <StatusBadge tone="neutral">{KIND_LABEL[row.kind] ?? "Lainnya"}</StatusBadge>
                  {row.is_default && <StatusBadge tone="success">Utama</StatusBadge>}
                  {!row.active && <StatusBadge tone="locked">Nonaktif</StatusBadge>}
                </div>
                {sm && held.length > 0 && <p className={muted}>{sm.items} item, {sm.batches} batch{sm.unfit ? `, ${sm.unfit} tidak layak pakai` : ""}{row.open_vials ? `, ${row.open_vials} vial terbuka` : ""}</p>}
              </div>
              {d.write && <EditDepot ctx={d.ctx} depot={row} rooms={d.rooms} />}
            </div>
            {det && held.length === 0 && <p className={muted}>Belum ada stok di depot ini.</p>}
            {held.length > 0 && rows.length === 0 && <p className={muted}>{cari ? `Tidak ada yang cocok dengan "${cari}" di sini.` : `Tidak ada batch "${filter.label}" di sini.`}</p>}
            {rows.length > 0 && (
              <DataTable caption={`Stok ${row.name}`} from="40em" rows={rows} rowKey={(h) => h.batch_id} columns={[
                { id: "item", label: "Item", cell: (h) => <ItemCell href={`/stok/item/${h.item_id}${branchQ(d.role, d.branch.id)}`} name={h.name} /> },
                { id: "batch", label: "Batch", cell: (h) => h.batch_no },
                { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (h) => date(h.expiry) },
                { id: "kondisi", label: "Kondisi", cell: (h) => (h.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[h.unfit] ?? "Tidak layak"}</StatusBadge> : h.near !== null ? <StatusBadge tone={nearTone(h.near)}>{h.near === 0 ? "Kedaluwarsa hari ini" : `${h.near} hari lagi`}</StatusBadge> : "Layak pakai") },
                { id: "jumlah", label: "Jumlah", numeric: true, cell: (h) => `${qf.format(h.quantity)} ${h.unit}` },
              ]} />
            )}
          </section>
        );
      })}
    </ListPage>
  );
}

export default function DepotPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat depot" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
