// Pemasok detail: contact, terms, the receipts (unit cost for cost readers) and returns at the branches the reader sees.
import { Building2, ClipboardList, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { branchHref } from "../../../../../components/shell/branch-select";
import { type DataColumn, DataTable, Pager } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { formatPhone } from "../../../../../lib/phone";
import { Facts } from "../../../../../components/templates/facts";
import { loadSupplier } from "../../data";
import { Corrected, Counted, factLink, link, Main, muted, NotOkState, Saved } from "../../frame";
import { SupplierAccounts } from "../../utang/pay-forms";
import { accountRows } from "../../utang/pay-model";
import { canSee, date, LICENCE_KIND, qty, RETURN_REASON, rp } from "../../labels";

export const metadata: Metadata = { title: "Pemasok · Pembelian" };
const SHOWN = 30;
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { ok } = await searchParams;
  const d = await loadSupplier(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Pemasok" page="/pembelian/pemasok" who="pemasok" />;
  if (!canSee(d.p.role, "pemasok")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Pemasok" page="/pembelian/pemasok" who="pemasok" />;
  const s = d.supplier;
  type Receipt = (typeof s.receipts)[number];
  const cost: DataColumn<Receipt>[] = d.p.money ? [{ id: "harga", label: "Harga satuan", numeric: true, cell: (r) => (r.unit_cost != null ? `${rp(r.unit_cost)}/${r.unit}` : "Belum tersedia"), off: (r) => r.unit_cost == null }] : [];
  const l = d.licences.records[0];
  const licences = ([
    ["Jenis", l && LICENCE_KIND[l.kind]], ["Nomor izin", l?.licence_no], ["Izin sampai", l && (l.licence_until ? date(l.licence_until) : "Tanpa tanggal akhir")],
    ["Sertifikat", l?.certificate_no], ["Sertifikat sampai", l && date(l.certificate_until)], ["Dicatat", l && `${date(l.recorded_at)} oleh ${l.recorded_by}`],
  ] as [string, React.ReactNode][]).filter(([, v]) => v);
  const goods = (r: { id: string; item: string; batch_no: string; reversed?: boolean }) => <ItemCell href={d.receiptOf[r.id] && `/pembelian/penerimaan/${d.receiptOf[r.id]}`} name={r.item} code={`Batch ${r.batch_no}`} badge={r.reversed && <Corrected />} />;
  const contact = ([
    ["Nama", s.contact_name],
    ["Telepon", s.phone && <a href={`tel:${s.phone}`} className={factLink}>{formatPhone(s.phone)}</a>],
    ["Email", s.email && <a href={`mailto:${s.email}`} className={factLink}>{s.email}</a>],
    ["Alamat", s.address],
  ] as [string, React.ReactNode][]).filter(([, v]) => v);
  return (
    <DetailPage as="section" title={s.name} subtitle="Pemasok" avatar={<Building2 />} back={{ label: "Pemasok", href: "/pembelian/pemasok" }}
      status={s.active ? { tone: "success", label: "Aktif" } : { tone: "locked", label: "Nonaktif" }}
      secondary={d.p.can_supplier ? [{ label: "Ubah Pemasok", href: `/pembelian/pemasok/${s.id}/ubah`, icon: <Pencil /> }] : undefined}
      primaryAction={d.p.can_po && s.active ? { label: "Buat PO", href: `/pembelian/po/baru?pemasok=${s.id}`, icon: <ClipboardList /> } : undefined}
      facts={[...(d.owed && canSee(d.p.role, "utang") ? [["Belum dibayar", <Link key="u" href={branchHref("/pembelian/utang", "", { cari: s.name })} className={factLink}>{d.owed.n === 0 ? "Tidak ada" : `${rp(Number(d.owed.rp))}, ${d.owed.n} faktur`}</Link>] as [string, React.ReactNode]] : []), ["Syarat bayar", `${s.payment_terms_days} hari`], ...(d.supply.delivery_weeks ? [["Lama kirim", `${d.supply.delivery_weeks} minggu`] as [string, string]] : []), ...(d.supply.return_days ? [["Terima retur sampai", `${d.supply.return_days} hari sebelum kedaluwarsa`] as [string, string]] : []), ...(s.npwp ? [["NPWP", s.npwp] as [string, string]] : [])]}
      sections={[
        { id: "pemasok-penerimaan", label: "Penerimaan", content: s.receipts.length === 0 ? <p className={muted}>Belum ada penerimaan.</p> : (
          <div className="grid min-w-0 gap-3">
            <DataTable caption="Penerimaan dari pemasok ini" from={d.p.money ? "48em" : "32em"} rows={s.receipts.slice(0, SHOWN)} rowKey={(r) => r.id} columns={[
              { id: "barang", label: "Barang", cell: goods },
              { id: "tanggal", label: "Tanggal", cell: (r) => date(r.received_at) },
              { id: "jumlah", label: "Jumlah", numeric: true, cell: (r) => <Counted not={r.reversed}>{`${qty(r.quantity)} ${r.unit}`}</Counted> },
              ...cost,
            ]} />
            <Pager shown={SHOWN} total={s.receipts.length} noun="penerimaan terbaru" />
          </div>
        ) },
        { id: "pemasok-retur", label: "Retur", content: s.returns.length === 0 ? <p className={muted}>Belum ada retur.</p> : (
          <div className="grid min-w-0 gap-3">
            <DataTable caption="Retur ke pemasok ini" rows={s.returns.slice(0, SHOWN)} rowKey={(r) => r.id} columns={[
              { id: "barang", label: "Barang", cell: goods },
              { id: "tanggal", label: "Tanggal", cell: (r) => date(r.returned_at) },
              { id: "jumlah", label: "Jumlah", numeric: true, cell: (r) => `${qty(r.quantity)} ${r.unit}` },
              { id: "alasan", label: "Alasan", cell: (r) => RETURN_REASON[r.reason] },
            ]} />
            <Pager shown={SHOWN} total={s.returns.length} noun="retur terbaru" />
          </div>
        ) },
        // STOCK-29 (0234): medicine is ordered only from a supplier with a current licence and certificate.
        { id: "pemasok-izin", label: "Izin pemasok obat", side: true, content: d.licences.cash ? <p className={muted}>Pembelian Tunai tidak dipakai untuk membeli obat.</p> : (
          <div className="grid min-w-0 gap-3">
            <StatusBadge tone={d.licences.licensed ? "success" : "warning"}>{d.licences.licensed ? "Masih berlaku" : l ? "Sudah habis" : "Belum dicatat"}</StatusBadge>
            {licences.length > 0 && <Facts rows={licences} />}
            {d.licences.records.length > 1 && <p className={muted}>{`${d.licences.records.length - 1} catatan sebelumnya tersimpan.`}</p>}
            {d.licences.can_record && <Link href={`/pembelian/pemasok/${s.id}/izin`} className={`${link} justify-self-start`}>{l ? "Perbarui Izin" : "Catat Izin"}</Link>}
          </div>
        ) },
        ...(d.accounts ? [{ id: "pemasok-rekening", label: "Rekening pembayaran", side: true, content: <SupplierAccounts ctx={d.ctx} supplier={s.id} name={s.name} rows={accountRows(d.accounts)} may={d.p.role !== "auditor"} /> }] : []),
        // Audit V3 P2: phone and email tappable.
        { id: "pemasok-kontak", label: "Kontak", side: true, content: contact.length === 0 ? <p className={muted}>Belum ada data kontak.</p> : <Facts rows={contact} /> },
      ]}>
      <Saved ok={ok} />
    </DetailPage>
  );
}

export default function PemasokDetailPage(props: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense></Main>;
}
