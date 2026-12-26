// Catat Faktur from the uninvoiced receipts of a branch (T-067 writer); purchasing and finance. The recorded invoice opens.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { loadPo, loadUninvoiced } from "../../data";
import { InvoiceForm } from "../invoice-form";
import { AskBranch, branchQ, Main, NotOkState, wideRole } from "../../frame";
import { date, NO_INVOICE, qty } from "../../labels";

export const metadata: Metadata = { title: "Catat Faktur · Pembelian" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { cabang, pemasok, po } = await searchParams;
  const d = await loadUninvoiced(typeof cabang === "string" ? cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Catat Faktur" page="/pembelian/utang" who="invoice" />;
  if (!d.p.can_invoice || !d.ov) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Catat Faktur" page="/pembelian/utang" who="invoice" />;
  if (d.all) return <><PageTitle title="Catat Faktur" back={{ label: "Utang Pemasok", href: "/pembelian/utang" }} /><AskBranch branches={d.p.branches} path="/pembelian/utang/baru" /></>;
  const { uninvoiced, today } = d.ov;
  const q = branchQ(d.p.role, d.branch.id);
  // opened from a PO: only its own goods are ticked, the others of the supplier stay in the list
  const from = typeof po === "string" ? await loadPo(po) : null;
  const own = from?.kind === "ok" ? new Set(from.po.receipts.flatMap((r) => r.lines.map((l) => l.receipt_id))) : null;
  return (
    <>
      <PageTitle title="Catat Faktur" subtitle={`Dari penerimaan barang di ${d.branch.name}`} back={{ label: "Utang Pemasok", href: `/pembelian/utang${q}` }} />
      {uninvoiced.length === 0 ? <BlockedState reason={NO_INVOICE} unblock="Faktur baru dicatat setelah ada penerimaan barang" /> : (
        <InvoiceForm key={`${d.branch.id}${String(pemasok ?? "")}${String(po ?? "")}`} off={own ? uninvoiced.filter((u) => !own.has(u.receipt_id)).map((u) => u.receipt_id) : []} ctx={d.ctx} branch={wideRole(d.p.role) ? d.branch.id : null} q={q} today={today} supplier={uninvoiced.find((u) => u.supplier_id === pemasok)?.supplier_id}
          suppliers={d.p.suppliers.filter((s) => uninvoiced.some((u) => u.supplier_id === s.id))}
          uninvoiced={uninvoiced.map((u) => ({ receipt_id: u.receipt_id, note: d.notes[u.receipt_id] ?? u.receipt_id, title: `${date(u.received_at)} · ${u.delivery_note ? `Surat jalan ${u.delivery_note}` : "Tanpa surat jalan"}`, supplier_id: u.supplier_id, label: `${date(u.received_at)} · ${u.item} · ${qty(u.quantity)} ${u.unit}${u.delivery_note ? ` · ${u.delivery_note}` : ""}`, grni: Number(u.grni) }))} />
      )}
    </>
  );
}

export default function CatatFakturPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
