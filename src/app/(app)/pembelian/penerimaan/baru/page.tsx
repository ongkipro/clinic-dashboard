// Terima Barang: against a PO (?po=, its open lines, the unit cost is the PO's), without one (items with their cost), or the receipt that
// purchasing prepared (?siap=, the pharmacist confirms it). Pharmacist and purchasing.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { formatQtyId } from "../../../../../modules/import/sheet";
import type { ReceiptDraft } from "../../../../../modules/purchasing/rules/rules";
import { loadReceiveForm } from "../../data";
import { Fresh } from "../../forms";
import { AskBranch, branchQ, Main, NotOkState, nothingToOrder, wideRole } from "../../frame";
import { openLines } from "../../labels";
import { ReceiveForm } from "../receive-form";

export const metadata: Metadata = { title: "Terima Barang — Pembelian — Clinic Dashboard" };
const TITLE = "Terima Barang";

const typed = (d: ReceiptDraft) => d.lines.map((l) => ({ item: l.item_id, name: l.name, unit: l.unit, batch: l.batch_no, expiry: l.expiry, quantity: formatQtyId(Number(l.quantity)) }));
async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const d = await loadReceiveForm({ cabang: one(q.cabang), po: one(q.po), siap: one(q.siap) });
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/po" />;
  if (!d.p.can_receive) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/po" />;
  const { po, draft, facts, own } = d;
  const branch = wideRole(d.p.role) ? d.at.id : null;
  // sent back with a reason: the same goods again, to be repaired and saved as a new receipt
  if (draft?.state === "returned" && (!po || openLines(po).length > 0)) {
    const back = `/pembelian/penerimaan/disiapkan/${draft.id}`;
    return (
      <>
        <PageTitle title={TITLE} subtitle={`${draft.po_number ?? "Tanpa PO"} dari ${draft.supplier_name}. Dikembalikan: ${draft.close_reason}`} back={{ label: "Penerimaan yang Disiapkan", href: back }} />
        <Fresh key={draft.id}><ReceiveForm ctx={d.ctx} branch={branch} role={d.p.role} supplier={draft.supplier_id} po={po?.id} own={own} facts={facts} back={back} note={draft.delivery_note} mismatch={draft.checks.mismatch} lines={typed(draft)} /></Fresh>
      </>
    );
  }
  if (draft) {
    const back = `/pembelian/penerimaan/disiapkan/${draft.id}`;
    return (
      <>
        <PageTitle title="Konfirmasi Penerimaan" subtitle={`${draft.po_number ?? "Tanpa PO"} dari ${draft.supplier_name}. Disiapkan ${draft.prepared_by}; cocokkan dengan barangnya, lalu perbaiki bila berbeda.`} back={{ label: "Penerimaan yang Disiapkan", href: back }} />
        {d.p.role !== "pharmacist" || draft.state !== "waiting" ? <BlockedState reason={draft.state === "waiting" ? "Penerimaan ini menunggu Apoteker" : "Penerimaan ini sudah dikonfirmasi atau dikembalikan"} unblock={draft.state === "waiting" ? "Apoteker cabang ini yang mengonfirmasinya" : "Buka daftar Penerimaan untuk melihat hasilnya"} /> : (
          <Fresh key={draft.id}><ReceiveForm ctx={d.ctx} branch={branch} role={d.p.role} supplier={draft.supplier_id} po={po?.id} draft={draft.id} facts={facts} back={back} note={draft.delivery_note} mismatch={draft.checks.mismatch}
            lines={typed(draft)} /></Fresh>
        )}
      </>
    );
  }
  if (po) {
    const lines = openLines(po);
    return (
      <>
        <PageTitle title={TITLE} subtitle={`${po.number} dari ${po.supplier_name}`} back={{ label: po.number, href: `/pembelian/po/${po.id}` }} />
        {lines.length === 0 ? <BlockedState reason="PO ini tidak menunggu barang" unblock="Barang diterima setelah PO dikirim ke pemasok dan sebelum semuanya datang" /> : (
          <Fresh key={po.id}><ReceiveForm ctx={d.ctx} branch={branch} role={d.p.role} supplier={po.supplier_id} po={po.id} own={own} facts={facts} back={`/pembelian/po/${po.id}`} done={`/pembelian/po/${po.id}`}
            lines={lines.map((l) => ({ item: l.item_id, name: l.name, unit: l.unit, open: Number(l.ordered) - Number(l.received), got: Number(l.received) }))} /></Fresh>
        )}
      </>
    );
  }
  if (d.all) return <><PageTitle title={TITLE} back={{ label: "Penerimaan", href: "/pembelian/penerimaan" }} /><AskBranch branches={d.p.branches} path="/pembelian/penerimaan/baru" /></>;
  const list = `/pembelian/penerimaan${branchQ(d.p.role, d.branch.id)}`;
  return (
    <>
      <PageTitle title={TITLE} subtitle={`Tanpa PO, untuk ${d.branch.name}. Barang dari PO diterima di halaman PO-nya.`} back={{ label: "Penerimaan", href: list }} />
      {nothingToOrder(d.p) ?? (
        <Fresh key={d.branch.id}><ReceiveForm ctx={d.ctx} branch={branch} role={d.p.role} facts={facts} back={list} suppliers={d.p.suppliers.filter((s) => s.active)} items={d.p.items} /></Fresh>
      )}
    </>
  );
}

export default function TerimaBarangPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
