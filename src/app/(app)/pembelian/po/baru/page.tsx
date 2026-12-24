// Buat PO: a new draft for one branch (po_save), on a page of its own because its lines are many. Purchasing, admin pusat, owner, manager.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { loadPoForm } from "../../data";
import { Fresh } from "../../form-parts";
import { AskBranch, branchQ, Main, NotOkState, nothingToOrder, wideRole } from "../../frame";
import { PoForm } from "../po-form";
import { formatQtyId } from "../../../../../modules/import/sheet";
import { orderedText } from "../../../stok/labels";
import { MAX_LINES } from "../[id]/ubah/model";

export const metadata: Metadata = { title: "Buat PO · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { cabang, dari, barang } = await searchParams;
  const low = dari === "menipis";
  const d = await loadPoForm(typeof cabang === "string" ? cabang : undefined, low, typeof barang === "string" ? barang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Buat PO" page="/pembelian/po" />;
  if (!d.p.can_po) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Buat PO" page="/pembelian/po" />;
  if (d.all) return <><PageTitle title="Buat PO" back={{ label: "Order Pembelian (PO) & Penerimaan", href: "/pembelian/po" }} /><AskBranch branches={d.p.branches} path={`/pembelian/po/baru${low ? "?dari=menipis" : ""}`} /></>;
  const prefill = d.low?.fill.slice(0, MAX_LINES).map((x) => ({ item: x.item, quantity: formatQtyId(x.quantity), price: "" }));
  const list = `/pembelian/po${branchQ(d.p.role, d.branch.id)}`;
  return (
    <>
      <PageTitle title="Buat PO" subtitle={`Untuk ${d.branch.name}. Disimpan sebagai draf dulu, belum dikirim ke pemasok.`} back={{ label: "Order Pembelian (PO) & Penerimaan", href: list }} />
      {d.low && <p role="note" className="m-0 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground">
        {d.low.fill.length === 0 ? (d.low.known.length > 0 ? "Semua yang kurang sudah dipesan, jadi barisnya masih kosong." : "Tidak ada item di bawah batas minimum di cabang ini, jadi barisnya masih kosong.")
          : `Diisi dari ${d.low.fill.length > MAX_LINES ? `${MAX_LINES} dari ${d.low.fill.length}` : d.low.fill.length} item di bawah batas minimum, masing-masing sampai jumlah target. Periksa jumlahnya, pilih pemasok, dan hapus yang dibeli dari pemasok lain.`}
        {d.low.known.map((i) => <span key={i.item} className="block [overflow-wrap:anywhere]">{`${i.name}: ${orderedText(i.ordered, i.unit)}.`}</span>)}
      </p>}
      {nothingToOrder(d.p) ?? (
        <Fresh key={`${d.branch.id}${low}`}><PoForm lines={prefill} ctx={d.ctx} back={list} branch={wideRole(d.p.role) ? d.branch.id : null} suppliers={d.p.suppliers.filter((s) => s.active)} items={d.p.items} packs={d.packs} last={d.last} /></Fresh>
      )}
    </>
  );
}

export default function BuatPoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
