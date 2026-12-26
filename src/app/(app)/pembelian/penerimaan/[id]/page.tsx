// One goods receipt (N09, 0234): what came, what was checked on arrival, the owner's decision when it came without a PO, and Koreksi
// Penerimaan while nothing of it was used. Money for cost readers only.
import { PackageCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { loadReceipt } from "../../data";
import { branchQ, card, Counted, factLink, FOOT_CARD, Main, muted, NotOkState, Saved } from "../../frame";
import { canSee, date, qty, RECEIPT_BLOCK, REVIEW_STATE, rp } from "../../labels";
import { ReceiptAsk, ReceiptReverse } from "../../rules-forms";

export const metadata: Metadata = { title: "Rincian Penerimaan · Pembelian" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { ok } = await searchParams;
  const d = await loadReceipt(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Rincian Penerimaan" page="/pembelian/po" who="penerimaan" />;
  if (!canSee(d.p.role, "penerimaan")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Rincian Penerimaan" page="/pembelian/po" who="penerimaan" />;
  const r = d.receipt;
  type Line = (typeof r.lines)[number];
  const value: DataColumn<Line>[] = d.p.money ? [{ id: "nilai", label: "Nilai", numeric: true, cell: (l) => <Counted not={!!r.reversed}>{rp(l.grni)}</Counted> }] : [];
  const facts: [string, React.ReactNode][] = [
    ["Pemasok", <Link key="p" href={`/pembelian/pemasok/${r.supplier_id}`} className={factLink}>{r.supplier_name}</Link>],
    ["PO", r.po_id && r.po_number ? <Link key="o" href={`/pembelian/po/${r.po_id}`} className={factLink}>{r.po_number}</Link> : "Tanpa PO"],
    ["Diterima", `${date(r.received_at)}${r.received_by ? ` oleh ${r.received_by}` : ""}`],
    ["Nomor surat jalan", r.delivery_note ?? "Tidak dicatat"],
    ["Masuk ke", !r.reversed && r.depot],
    ["Nilai", d.p.money && <Counted key="n" not={!!r.reversed}>{rp(r.lines.reduce((n, l) => n + Number(l.grni ?? 0), 0))}</Counted>],
    ["Suhu saat datang", r.checks?.temperature != null && `${qty(r.checks.temperature)} °C`],
  ];
  const review = r.review;
  return (
    <>
      <DetailPage as="section" title={`Penerimaan ${r.supplier_name}`} subtitle={r.branch_name} avatar={<PackageCheck />} back={{ label: "Penerimaan", href: `/pembelian/penerimaan${branchQ(d.p.role, r.branch_id)}` }}
        status={r.reversed ? { tone: "locked", label: "Dikoreksi" } : review && review.state !== "approved" ? REVIEW_STATE[review.state] : { tone: "success", label: "Diterima" }}
        facts={facts.filter(([, v]) => v)}
        sections={[{ id: "penerimaan-barang", label: "Barang yang diterima", content: (
          <DataTable caption="Barang yang diterima" rows={r.lines} rowKey={(l) => l.receipt_id} columns={[
            { id: "barang", label: "Barang", cell: (l) => <ItemCell name={l.item} code={`Batch ${l.batch_no}`} badge={l.bonus && <StatusBadge tone="neutral">Bonus</StatusBadge>} /> },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (l) => date(l.expiry) },
            { id: "jumlah", label: "Jumlah", numeric: true, cell: (l) => <Counted not={!!r.reversed}>{`${qty(l.quantity)} ${l.unit}`}</Counted> },
            ...value,
            { id: "faktur", label: "Faktur", cell: (l) => (r.reversed ? "Dibatalkan" : l.bonus ? "Bonus, tidak ditagih" : l.invoiced ? "Sudah difakturkan" : "Belum difakturkan"), off: (l) => !l.invoiced },
          ]} />
        ) }]}>
        <div className="grid min-w-0 gap-4 empty:hidden">
          <Saved ok={r.reversed ? undefined : ok} />
          {r.reversed && <BlockedState reason={`Dikoreksi ${r.reversed.by} pada ${date(r.reversed.at)}: ${r.reversed.reason}`} unblock="Stok, utang, dan sisa PO sudah kembali seperti sebelum penerimaan ini" />}
          {r.held && !r.reversed && <BlockedState reason="Batch ini ditahan karena datang tanpa surat pesanan yang ditandatangani Apoteker" unblock="Apoteker memeriksa asal barangnya, lalu melepas batchnya di halaman Stok" />}
          {r.checks?.mismatch && (
            <section aria-label="Yang tidak cocok" className={card}>
              <h2 className="m-0 text-base font-semibold text-foreground">Yang tidak cocok</h2>
              <p className="m-0 text-sm text-foreground [overflow-wrap:anywhere]">{r.checks.mismatch}</p>
              <p className={muted}>Hanya barang yang diterima di atas yang masuk stok dan boleh ditagih pemasok.</p>
            </section>
          )}
          {review && !r.reversed && (
            <section aria-label="Persetujuan Owner" className={card}>
              <h2 className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-base font-semibold text-foreground">Persetujuan Owner <StatusBadge tone={REVIEW_STATE[review.state].tone}>{REVIEW_STATE[review.state].label}</StatusBadge></h2>
              {review.state === "pending" && <p className={muted}>Barang ini datang tanpa PO dan nilainya mencapai batas persetujuan Owner. Barangnya sudah masuk stok; fakturnya baru dapat dibayar setelah Owner menyetujui.</p>}
              {review.state === "approved" && <p className={muted}>Owner sudah menyetujui. Fakturnya boleh dibayar.</p>}
              {review.state === "rejected" && <p className="m-0 text-sm text-foreground [overflow-wrap:anywhere]">{`Alasan Owner: ${review.reason ?? "tidak ditulis"}. Kembalikan barangnya lewat Retur ke Pemasok.`}</p>}
              {review.state === "pending" && d.p.role === "owner" && <Link href={`/persetujuan/${review.approval_id}`} className={`${factLink} justify-self-start`}>Putuskan di Persetujuan</Link>}
              {(review.state === "rejected" || review.state === "cancelled") && d.p.can_receive && <ReceiptAsk ctx={d.ctx} id={r.id} />}
            </section>
          )}
        </div>
      </DetailPage>
      {d.p.can_receive && !r.reversed && (r.blocker ? <p className={muted}>{RECEIPT_BLOCK[r.blocker]}</p> : <div className={FOOT_CARD}><ReceiptReverse ctx={d.ctx} id={r.id} /></div>)}
    </>
  );
}

export default function RincianPenerimaanPage(props: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense></Main>;
}
