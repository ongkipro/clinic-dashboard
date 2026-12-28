// PO detail: lines (ordered, received; price for cost readers) and the receipts. The header holds the next step: Tandai Terkirim for a
// draft that may be sent (it records that a person sent it; nothing is sent from here), Terima Barang (a page of its own) while a sent PO still waits for goods; Ubah PO for a draft; Tutup PO when the
// rest will not come; Batalkan last. Catat Faktur stands beside them once goods came that no invoice covers.
import { ClipboardList, PackagePlus, Pencil, Printer, ReceiptText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { loadPo } from "../../data";
import { PoCancel, PoClose, PoSend } from "../../forms";
import { branchQ, card, Corrected, Counted, factLink, FOOT_CARD, muted, NotOkState, Saved } from "../../frame";
import { MedicinePanel } from "./medicine";
import { PoApprovalPanel, poActionState } from "./approval";
import { canSee, date, discountText, openLines, poState, qty, rp } from "../../labels";

export const metadata: Metadata = { title: "Order Pembelian (PO) · Pembelian" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { ok } = await searchParams;
  const d = await loadPo(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Order Pembelian (PO)" page="/pembelian/po" who="po" />;
  if (!canSee(d.p.role, "po")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Order Pembelian (PO)" page="/pembelian/po" who="po" />;
  const po = d.po;
  const send = d.p.can_po && poActionState(po.state, d.approval) === "draft";
  const rest = openLines(po);
  const receive = d.p.can_receive && rest.length > 0;
  const toInvoice = d.p.can_invoice && po.receipts.some((r) => !r.reversed && r.lines.some((l) => !l.invoiced && !l.bonus));
  const mismatch = po.receipts.filter((r) => !r.reversed && r.checks?.mismatch);
  type Line = (typeof po.lines)[number];
  const price: DataColumn<Line>[] = d.p.money ? [{ id: "harga", label: "Harga satuan", numeric: true, cell: (l) => (l.unit_price != null ? <>{`${rp(l.unit_price)}/${l.unit}`}{l.list_price != null && <span className="block text-xs text-muted-foreground">{discountText(l)}</span>}</> : "Belum tersedia"), off: (l) => l.unit_price == null }] : [];
  const facts: [string, React.ReactNode][] = [
    ["Pemasok", <Link key="p" href={`/pembelian/pemasok/${po.supplier_id}`} className={factLink}>{po.supplier_name}</Link>],
    ["Dibuat", date(po.created_at)],
    ["Dikirim", po.sent_at && date(po.sent_at)],
    ["Perkiraan tiba", po.expected_date && date(po.expected_date)],
    ["Total", po.total != null && rp(po.total)],
    ["Dibayar di muka", po.advance && `${rp(po.advance.paid)}${Number(po.advance.left) > 0 ? `, belum dipakai ${rp(po.advance.left)}` : ", sudah dipakai untuk faktur"}`],
    ["Catatan", po.note],
    ["Pemasok ini, 7 hari", d.facts.week && d.facts.week.entries > 1 && `Total 7 hari ${rp(d.facts.week.total)}`],
  ];
  return (
    <>
      <DetailPage as="section" title={po.number} avatar={<ClipboardList />} back={{ label: "Order Pembelian (PO) & Penerimaan", href: `/pembelian/po${branchQ(d.p.role, po.branch_id)}` }} status={poState(po)}
        secondary={[...(po.state === "draft" && d.p.can_po && d.p.money ? [{ label: "Ubah PO", href: `/pembelian/po/${po.id}/ubah`, icon: <Pencil /> }] : []),
          ...(po.state !== "cancelled" ? [{ label: d.facts.medicine ? "Cetak Surat Pesanan" : "Cetak PO", href: `/pembelian/po/${po.id}/cetak`, icon: <Printer /> }] : []),
          ...(toInvoice ? [{ label: "Catat Faktur", href: `/pembelian/utang/baru?cabang=${po.branch_id}&pemasok=${po.supplier_id}&po=${po.id}`, icon: <ReceiptText /> }] : [])]}
        primaryAction={receive && !d.facts.draft ? { label: "Terima Barang", href: `/pembelian/penerimaan/baru?po=${po.id}`, icon: <PackagePlus /> }
          : d.facts.draft ? { label: "Buka Penerimaan", href: `/pembelian/penerimaan/disiapkan/${d.facts.draft.id}`, icon: <PackagePlus /> } : undefined}
        actionSlot={send && <PoSend ctx={d.ctx} po={po.id} what={`${po.number} ke ${po.supplier_name}${po.total != null ? `, total ${rp(po.total)},` : ""}`} />}
        facts={facts.filter(([, v]) => v)}
        sections={[
          { id: "po-item", label: "Barang yang dipesan", content: (
            <DataTable caption="Item PO" from="32em" rows={po.lines.filter((l) => l.active)} rowKey={(l) => l.id} columns={[
              { id: "item", label: "Item", cell: (l) => <ItemCell name={l.name} /> },
              { id: "dipesan", label: "Dipesan", numeric: true, cell: (l) => `${qty(l.ordered)} ${l.unit}` },
              { id: "diterima", label: "Diterima", numeric: true, cell: (l) => `${qty(l.received)} ${l.unit}` },
              ...price,
            ]} />
          ) },
          ...(po.receipts.length > 0 ? [{ id: "po-penerimaan", label: "Penerimaan", content: (
            <DataTable caption="Penerimaan PO" rows={po.receipts.flatMap((r) => r.lines.map((l) => ({ ...l, at: r.received_at, note: r.delivery_note, receipt: r.id, reversed: !!r.reversed })))} rowKey={(l) => l.receipt_id} columns={[
              { id: "item", label: "Item", cell: (l) => <ItemCell name={l.item} badge={l.reversed ? <Corrected /> : l.bonus && <StatusBadge tone="neutral">Bonus</StatusBadge>} /> },
              { id: "tanggal", label: "Tanggal", cell: (l) => <Link href={`/pembelian/penerimaan/${l.receipt}`} className={`${factLink} whitespace-nowrap`}>{date(l.at)}</Link> },
              { id: "surat", label: "Surat jalan", cell: (l) => l.note ?? "Tidak ada", off: (l) => !l.note },
              { id: "batch", label: "Batch", cell: (l) => l.batch_no },
              { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (l) => date(l.expiry) },
              { id: "jumlah", label: "Jumlah", numeric: true, cell: (l) => <Counted not={l.reversed}>{`${qty(l.quantity)} ${l.unit}`}</Counted> },
            ]} />
          ) }] : []),
        ]}>
        {/* the address keeps ?ok= after Kirim or Batalkan: "PO dibuat sebagai draf." is said of a draft only */}
        <div className="grid min-w-0 gap-4 empty:hidden">
          <Saved ok={po.state === "draft" || ok === "terima" ? ok : undefined} />
          {send && <p className={muted}>Cetak PO atau simpan sebagai PDF, kirim ke pemasok, lalu tekan Tandai Terkirim. Sistem tidak mengirimnya sendiri.</p>}
          {po.state === "sent" && d.p.can_po && <p className={muted}>PO ini tercatat sudah dikirim ke pemasok. Bila belum, cetak atau simpan sebagai PDF lalu kirim sendiri.</p>}
          {mismatch.length > 0 && (
            <section aria-label="Yang tidak cocok" className={card}>
              <h2 className="m-0 text-base font-semibold text-foreground">Yang tidak cocok</h2>
              {mismatch.map((r) => <p key={r.id} className="m-0 text-sm [overflow-wrap:anywhere]"><Link href={`/pembelian/penerimaan/${r.id}`} className={factLink}>{`Penerimaan ${date(r.received_at)}`}</Link>{`: ${r.checks!.mismatch}`}</p>)}
            </section>
          )}
          {po.closed_short_reason && <BlockedState reason={`PO ditutup sebelum lengkap: ${po.closed_short_reason}`} unblock="Buat PO baru bila barangnya masih perlu" />}
          {po.state === "cancelled" && <BlockedState reason={`PO dibatalkan: ${po.cancel_reason}`} unblock="Buat PO baru bila masih perlu" />}
          {d.facts.draft && <BlockedState reason="Penerimaan untuk PO ini sudah disiapkan" unblock="Apoteker memeriksa dan mengonfirmasinya dulu" />}
          <MedicinePanel ctx={d.ctx} po={po} f={d.facts} role={d.p.role} />
          <PoApprovalPanel ctx={d.ctx} po={po} a={d.approval} role={d.p.role} />
        </div>
      </DetailPage>
      {d.p.can_po && po.state === "partially_received" && !d.facts.draft && <div className={FOOT_CARD}><PoClose ctx={d.ctx} po={po.id} rest={rest.map((l) => `${l.name} · ${qty(Number(l.ordered) - Number(l.received))} ${l.unit}`).join(", ")} /></div>}
      {d.p.can_po && ["draft", "sent"].includes(po.state) && <div className={FOOT_CARD}><PoCancel ctx={d.ctx} po={po.id} /></div>}
    </>
  );
}

export default function PoDetailPage(props: Props) {
  return <Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense>; // the <main> is the frame of ../layout.tsx
}
