// One supplier invoice (UX-52 ▸ Utang): its amounts; the supplier's credit notes, then Bayar (finance); Batalkan with a reason while nothing is paid or credited
// (purchasing, finance; HYG-AUDIT-22), else what stands in the way. An expense's invoice is reversed where the expense is.
import { Building2, ReceiptText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DataTable } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { loadInvoice } from "../../data";
import { AllocateForm, ApplyCreditForm, PayForm, ReverseForm } from "../../forms";
import { InvoicePaperForm } from "../invoice-form";
import { VatCreditForm } from "../tax-forms";
import { branchQ, factLink, FOOT_CARD, muted, NotOkState, Saved, wideRole } from "../../frame";
import { canSee, date, INVOICE_STATE, invoiceNo, METHOD, PAY_BLOCK, PAY_UNBLOCK, qty, rp } from "../../labels";

export const metadata: Metadata = { title: "Faktur · Utang Pemasok · Pembelian" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { ok } = await searchParams;
  const d = await loadInvoice(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Faktur Pemasok" page="/pembelian/utang" who="utang" />;
  if (!canSee(d.p.role, "utang")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Faktur Pemasok" page="/pembelian/utang" who="utang" />;
  if (!d.found) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Faktur Pemasok" page="/pembelian/utang" who="utang" />;
  const { invoice: i, branch, today, lines, papers, tax } = d.found;
  const vatLeft = tax ? Number(tax.amount) - Number(tax.credited) : 0;
  const variance = Number(i.variance ?? 0);
  const open = i.state === "open";
  const settled = Number(i.paid) > 0 || Number(i.credited) > 0;
  const facts: [string, React.ReactNode][] = [
    ["Tanggal faktur", date(i.invoice_date)],
    ["Jatuh tempo", date(i.due_date)],
    ["Total", rp(i.total)],
    ["Selisih dari penerimaan", variance !== 0 && `${rp(Math.abs(variance))} ${variance > 0 ? "lebih mahal" : "lebih murah"}`],
    ["PPN", tax && `${rp(tax.amount)}, ${tax.included ? "termasuk di harga barang" : "ditambahkan di bawah harga barang"}`],
    ["Faktur pajak", tax?.number && tax.date && `${tax.number}, ${date(tax.date)}`],
    ["PPN dikreditkan", tax && Number(tax.credited) > 0 && rp(tax.credited)],
    ["Dibayar", rp(i.paid)],
    ["Alasan dibatalkan", d.found.reverse_reason],
    ["Dipotong nota kredit", Number(i.credited) > 0 && rp(i.credited)],
    ["Sisa", open && rp(i.outstanding)],
  ];
  return (
    <>
      <DetailPage as="section" title={`Faktur ${invoiceNo(i.number)}`} avatar={<ReceiptText />} back={{ label: "Utang Pemasok", href: `/pembelian/utang${branchQ(d.p.role, branch.id)}` }}
        subtitle={`Dari ${i.supplier_name}, untuk ${branch.name}`}
        status={i.overdue ? { tone: "danger", label: "Lewat jatuh tempo" } : INVOICE_STATE[i.state]}
        secondary={canSee(d.p.role, "pemasok") ? [{ label: "Buka Pemasok", href: `/pembelian/pemasok/${i.supplier_id}`, icon: <Building2 /> }] : undefined}
        facts={facts.filter(([, v]) => v)}
        sections={[
          ...(d.credits.length > 0 ? [{ id: "kredit", label: "Nota kredit dari pemasok ini", content: (
            <div className="grid min-w-0 gap-4">
              <p className={muted}>Potong dulu fakturnya dengan nota kredit ini, lalu bayar sisanya.</p>
              {d.credits.map((c) => <ApplyCreditForm key={c.id} ctx={d.ctx} credit={c.id} title={`${c.number}, tersedia ${rp(c.available)}`} invoices={[{ id: i.id, label: `${invoiceNo(i.number)} · sisa ${rp(i.outstanding)}` }]} />)}
            </div>
          ) }] : []),
          ...(open && d.p.can_pay && !i.blocked && d.found.advances.length > 0 ? [{ id: "muka", label: "Uang muka ke pemasok ini", content: (
            <div className="grid min-w-0 gap-4">
              <p className={muted}>Sudah dibayar sebelumnya. Pakai dulu untuk faktur ini, lalu bayar sisanya.</p>
              {d.found.advances.map((a) => (
                <div key={a.id} className="grid min-w-0 gap-2">
                  <p className="m-0 text-sm">{`Dibayar ${date(a.paid_on)}${a.po_number ? ` untuk ${a.po_number}${a.own ? ", PO faktur ini" : ""}` : ""}`}</p>
                  <AllocateForm ctx={d.ctx} payment={a.id} unallocated={Number(a.left)} invoices={[{ id: i.id, label: `${invoiceNo(i.number)} · sisa ${rp(i.outstanding)}` }]} only />
                </div>
              ))}
            </div>
          ) }] : []),
          ...(open && d.p.can_pay && !i.blocked ? [{ id: "bayar", label: "Bayar Faktur", content: (
            <PayForm ctx={d.ctx} branch={wideRole(d.p.role) ? branch.id : null} invoice={i.id} supplier={i.supplier_id} outstanding={Number(i.outstanding)} today={today} />
          ) }] : []),
          ...(lines.length > 0 ? [{ id: "faktur-barang", label: "Barang di faktur ini", content: (
            <DataTable caption="Barang di faktur ini" rows={lines} rowKey={(l) => l.receipt_id} columns={[
              { id: "barang", label: "Barang", cell: (l) => <ItemCell href={l.goods_receipt_id && canSee(d.p.role, "penerimaan") ? `/pembelian/penerimaan/${l.goods_receipt_id}` : undefined} name={l.item} code={`Batch ${l.batch_no}`} /> },
              ...(Object.keys(d.orders).length > 0 ? [{ id: "po", label: "PO", cell: (l: (typeof lines)[number]) => {
                const po = l.goods_receipt_id ? d.orders[l.goods_receipt_id] : undefined;
                return !po ? "Tanpa PO" : canSee(d.p.role, "po") ? <Link href={`/pembelian/po/${po.id}`} className={factLink}>{po.number}</Link> : po.number;
              } }] : []),
              { id: "jumlah", label: "Jumlah", numeric: true, cell: (l) => `${qty(l.quantity)} ${l.unit}` },
              { id: "terima", label: "Nilai penerimaan", numeric: true, cell: (l) => rp(l.grni) },
              { id: "faktur", label: "Nilai di faktur", numeric: true, cell: (l) => rp(l.amount) },
            ]} />
          ) }] : []),
          ...(d.payments.length > 0 ? [{ id: "faktur-bayar", label: "Pembayaran faktur ini", content: (
            <DataTable caption="Pembayaran faktur ini" rows={d.payments} rowKey={(x) => x.id} columns={[
              { id: "tanggal", label: "Tanggal bayar", cell: (x) => date(x.paid_on) },
              { id: "cara", label: "Cara bayar", cell: (x) => `${METHOD[x.method] ?? x.method}${x.reference ? ` · ${x.reference}` : ""}` },
              { id: "nilai", label: "Jumlah", numeric: true, cell: (x) => (x.reversed ? `${rp(x.amount)} (dibatalkan)` : rp(x.amount)) },
            ]} />
          ) }] : []),
          ...(tax?.can_credit && tax.number && vatLeft > 0 ? [{ id: "faktur-ppn", label: "Kreditkan PPN", content: <VatCreditForm ctx={d.ctx} invoice={i.id} left={vatLeft} number={tax.number} today={today} /> }] : []),
          ...(i.kind === "purchase" ? [{ id: "faktur-berkas", label: "Foto atau PDF faktur", content: (
            <div className="grid min-w-0 gap-3">
              {papers.length === 0 ? <p className={muted}>Belum ada berkas.</p> : (
                <ul className="m-0 grid list-none gap-1 p-0 text-sm">{papers.map((x) => <li key={x.id}><a href={`/pembelian/utang/berkas/${x.id}`} className={factLink}>{x.file_name}</a>{` · ${date(x.uploaded_at)}`}</li>)}</ul>
              )}
              {d.p.can_invoice && papers.length < 10 && <InvoicePaperForm ctx={d.ctx} invoice={i.id} count={papers.length} />}
            </div>
          ) }] : []),
        ]}>
        {i.blocked && <BlockedState reason={PAY_BLOCK[i.blocked]} unblock={PAY_UNBLOCK[i.blocked].how} />}
        <Saved ok={open && !settled ? ok : undefined} />
        {open && !d.p.can_pay && <p className={muted}>Pembayaran faktur dicatat oleh bagian Keuangan.</p>}
      </DetailPage>
      {open && d.p.can_invoice && (
        i.kind === "expense" ? <p className={muted}>Faktur ini berasal dari catatan biaya. Batalkan dari Keuangan › Biaya.</p>
        : settled ? <p className={muted}>{d.p.can_pay ? "Untuk membatalkan faktur ini, batalkan dulu pembayaran atau nota kredit yang sudah diterapkan di Utang Pemasok." : "Faktur ini baru dapat dibatalkan setelah bagian Keuangan membatalkan pembayaran atau nota kreditnya."}</p>
        : <div className={FOOT_CARD}><ReverseForm ctx={d.ctx} kind="invoice" id={i.id} label={`faktur ${i.number}`} amount={Number(i.total)} effect="Penerimaannya kembali menjadi belum difakturkan." /></div>
      )}
    </>
  );
}

export default function FakturPage(props: Props) {
  return <Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense>; // the <main> is the frame of ../layout.tsx
}
