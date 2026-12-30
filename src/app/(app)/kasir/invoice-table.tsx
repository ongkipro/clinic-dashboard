// The tagihan list of Kasir and Tagihan Terbuka: the patient links to the tagihan; number and date never break.
import Link from "next/link";
import { type DataColumn, DataTable } from "../../../components/templates/data-table";
import { buttonVariants } from "../../../components/ui/button";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { KasirQueue } from "../../../modules/cashier/kasir/kasir";
import { PatientCell } from "./patient-cell";
import { payState, rp, when } from "./labels";

type Row = KasirQueue["open"][number];
/** An open bill with what was sold on it: a package has its own page, the rest is a visit or a counter sale (AU-money-24). */
export type OpenRow = Row & { sold: "Paket" | "Kunjungan" | "Jual Cepat" };
const PATIENT: DataColumn<Row> = { id: "pasien", label: "Pasien", cell: (r) => <PatientCell p={r.patient} href={`/kasir/${r.id}`} /> };
const STATUS: DataColumn<Row> = { id: "status", label: "Status", cell: (r) => {
  const st = payState(r);
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
      <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
      {r.void_pending && <StatusBadge tone="warning">Pembatalan diajukan</StatusBadge>}
    </span>
  );
} };
// Number and date share a cell, so the table still fits a tablet.
const number = (tz: string): DataColumn<Row & { sold?: string }> => ({ id: "nomor", label: "Nomor", cell: (r) => (
  <span className="inline-grid">
    <span className="whitespace-nowrap">{r.number ?? "Draf"}</span>
    <span className="whitespace-nowrap text-xs text-muted-foreground">{r.issued_at ? when(r.issued_at, tz) : "Belum terbit"}</span>
    {r.sold && <span className="text-xs text-muted-foreground">{r.sold}</span>}
  </span>
) });
const money = (n: number) => <span className="whitespace-nowrap font-medium">{rp(n)}</span>;

// What is left to pay, with the next step of a role that takes payments.
export const openColumns = (pays: boolean, tz: string): [DataColumn<OpenRow>, ...DataColumn<OpenRow>[]] => [
  PATIENT,
  number(tz),
  { id: "jumlah", label: "Sisa", numeric: true, cell: (r) => (
    <span className="inline-grid justify-items-end">{money(r.outstanding)}{r.outstanding < r.total && <span className="whitespace-nowrap text-xs text-muted-foreground">{`dari ${rp(r.total)}`}</span>}</span>
  ) },
  STATUS,
  ...(pays ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: Row) => (r.void_pending ? "Menunggu keputusan" : (
    <Link href={`/kasir/${r.id}`} aria-label={`Terima Pembayaran ${r.number ?? ""} ${r.patient?.name ?? "Penjualan langsung"}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}><span>Terima<span className="@min-[28rem]:@max-[42rem]:hidden"> Pembayaran</span></span></Link>
  )), off: (r: Row) => r.void_pending }] : []),
];

export function InvoiceTable({ caption, rows, tz, branches = false }: { tz: string; caption: string; rows: (Row & { branch?: string })[]; /** bills of more than one branch */ branches?: boolean }) {
  return (
    <DataTable caption={caption} from="40em" rows={rows} rowKey={(r) => r.id} columns={[
      PATIENT,
      number(tz),
      ...(branches ? [{ id: "cabang", label: "Cabang", cell: (r: Row & { branch?: string }) => r.branch }] : []),
      { id: "jumlah", label: "Total", numeric: true, cell: (r) => money(r.total) },
      STATUS,
    ]} />
  );
}
