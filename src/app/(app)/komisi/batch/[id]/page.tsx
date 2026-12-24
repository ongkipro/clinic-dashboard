// One commission batch (UX-16): per-recipient lines with contribution types, gross, adjustments, carry-forward in/out and net payable;
// Ajukan Persetujuan (finance, after the closing day), Setujui Batch in Persetujuan (owner, not the requester), Tandai Dibayar (finance),
// Ekspor per penerima (CSV, once submitted). No patient data.
import { cn } from "cn";
import { Banknote, Download, HandCoins, ListChecks, Percent } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { type DataColumn, DataTable } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { DetailPage, ListPage } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import type { BatchBranch, BatchLine } from "../../../../../modules/commission/commission";
import { LIMIT_REACHED } from "../../../keuangan/export-refusal";
import { BATCH_READERS, loadBatch } from "../../data";
import { MarkPaidForm, SubmitBatchForm } from "../../forms";
import { BATCH, closes, day, METHOD, month, overdue, rp, TYPE } from "../../labels";

export const metadata: Metadata = { title: "Batch Komisi — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const BACK = { label: "Rekap Komisi & Batch", href: "/komisi" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const sum = (lines: BatchLine[], of: (l: BatchLine) => number) => lines.reduce((s, l) => s + of(l), 0);
// The amounts of a line in the order they add up. Since 0269: komisi + penurunan + potongan utang lama = dibayarkan, and beside it what is still owed.
// A batch from before it: komisi + penyesuaian + bawaan bulan lalu (shown negative) + dibawa ke bulan berikutnya = dibayarkan. A part that is zero for every recipient has no column, and without any part the commission is the payment, so it stands once.
// slip: the address of a person's slip, once the batch is paid (0278). With tax recorded the payment is shown before tax, the tax and what was received.
function columns(lines: BatchLine[], slip?: (staff: string) => string): [DataColumn<BatchLine>, ...DataColumn<BatchLine>[]] {
  const part = (id: string, label: string, of: (l: BatchLine) => number): DataColumn<BatchLine>[] =>
    lines.some((l) => of(l) !== 0) ? [{ id, label, numeric: true, cell: (l) => rp(of(l)), total: rp(sum(lines, of)) }] : [];
  const now = lines.every((l) => l.recovered !== null);
  const taxed = lines.some((l) => typeof l.withheld === "number" || typeof l.withheld === "string");
  const less = (n: number | null) => (Number(n) === 0 ? 0 : -Number(n));
  const parts = now ? [...part("penurunan", "Penurunan", (l) => less(l.lowered)), ...part("potongan", "Potongan utang lama", (l) => less(l.recovered))] : [
    ...part("penyesuaian", "Penyesuaian", (l) => Number(l.adjustments)),
    ...part("bawaan-masuk", "Bawaan bulan lalu", (l) => (Number(l.carry_forward_in) === 0 ? 0 : -Number(l.carry_forward_in))),
    ...part("bawaan-keluar", "Dibawa ke bulan berikutnya", (l) => Number(l.carry_forward_out)),
  ];
  return [
    { id: "penerima", label: "Penerima", cell: (l) => <PersonCell name={l.staff} href={slip?.(l.staff_id)} detail={slip && "Lihat slip"} /> },
    { id: "jenis", label: "Jenis kontribusi", cell: (l) => l.types.map((t) => TYPE[t]).join(", ") || (now ? "Belum ada komisi bulan ini" : "Bawaan dari bulan sebelumnya") },
    ...(parts.length > 0 ? [{ id: "komisi", label: "Komisi", numeric: true, cell: (l: BatchLine) => rp(Number(l.gross)), total: rp(sum(lines, (l) => Number(l.gross))) }] : []),
    ...parts,
    { id: "dibayarkan", label: taxed ? "Sebelum pajak" : "Dibayarkan", numeric: true, cell: (l) => <span className="font-semibold">{rp(Number(l.net_payable))}</span>, total: rp(sum(lines, (l) => Number(l.net_payable))) },
    ...(taxed ? [{ id: "pajak", label: "Pajak dipotong", numeric: true, cell: (l: BatchLine) => rp(less(l.withheld ?? 0)), total: rp(less(sum(lines, (l) => Number(l.withheld ?? 0)))) },
      { id: "diterima", label: "Diterima", numeric: true, cell: (l: BatchLine) => rp(Number(l.net_payable) - Number(l.withheld ?? 0)), total: rp(sum(lines, (l) => Number(l.net_payable) - Number(l.withheld ?? 0))) }] : []),
    ...(now ? part("sisa", "Sisa utang", (l) => Number(l.carry_forward_out)) : []),
  ];
}
// Per branch (0269); shown when the batch has more than one. "Antar cabang": paid by one branch for another branch of the same person.
const byBranch = (rows: BatchBranch[]): [DataColumn<BatchBranch>, ...DataColumn<BatchBranch>[]] => {
  const col = (id: string, label: string, of: (b: BatchBranch) => number): DataColumn<BatchBranch> => ({ id, label, numeric: true, cell: (b) => rp(of(b)), total: rp(rows.reduce((s, b) => s + of(b), 0)) });
  const minus = (n: number) => (n === 0 ? 0 : -n);
  return [{ id: "cabang", label: "Cabang", cell: (b) => b.branch }, col("komisi", "Komisi", (b) => b.earned - b.lowered), col("potongan", "Potongan utang lama", (b) => minus(b.recovered)),
    ...(rows.some((b) => b.between !== 0) ? [col("antar", "Antar cabang", (b) => minus(b.between))] : []), col("dibayarkan", "Dibayarkan", (b) => b.paid)];
};
const HALF = "Utang lama dipotong paling banyak setengah dari komisi bulan itu. Sisanya dibawa ke batch berikutnya.";

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const d = await loadBatch(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage title="Batch Komisi" back={BACK} state={{ kind: "permission", object: "batch komisi", page: "/komisi", roles: [...BATCH_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") notFound();
  const { batch: b, branches, preview } = d.d;
  const lines = preview.length > 0 ? preview : d.d.lines; // a draft as it stands now
  const until = closes(b.period_end);
  const cols = columns(lines, b.state === "paid" ? (staff) => `/komisi/batch/${b.id}/slip/${staff}` : undefined); // with the parts of the amount a table needs 896 px, or Dibayarkan (the last column) is out of view
  // What happens next and by whom. "Langkah berikutnya", not "Tindakan": in this app "Tindakan" is a treatment.
  const step = d.d.can_submit ? <SubmitBatchForm ctx={d.ctx} batch={b.id} seen={d.d.seen ?? ""} payOn={sum(lines, (l) => Number(l.net_payable)) > 0 ? d.d.window : null} />
    : d.d.can_pay && d.d.tax_on && lines.some((l) => Number(l.net_payable) > 0)
      ? <Link href={`/komisi/batch/${b.id}/bayar`} className={cn(buttonVariants(), "justify-self-start no-underline")}><Banknote aria-hidden="true" />Catat Pembayaran dan Pajak</Link>
    : d.d.can_pay ? <MarkPaidForm ctx={d.ctx} batch={b.id} total={sum(lines, (l) => Number(l.net_payable))} />
    : b.state === "draft" ? <p className={muted}>{b.open_period ? `Bulan ini belum selesai. Batch dapat diajukan setelah ${until}.` : "Menunggu Keuangan mengajukan batch ini."}</p>
    : b.state === "pending_approval" ? (!d.d.can_approve
      ? <p className={muted}>Menunggu persetujuan Owner.</p>
      : b.submitted_by_me
        ? <p className={muted}>Anda yang mengajukan batch ini; persetujuan oleh orang lain.</p>
        : <Link href="/persetujuan" className={cn(buttonVariants(), "no-underline")}><ListChecks aria-hidden="true" />Setujui di Persetujuan</Link>)
    : b.state === "approved" ? <p className={muted}>Menunggu Keuangan menandai batch ini dibayar.</p>
    : null;
  return (
    <DetailPage
      back={BACK}
      title={`Batch ${month(b.period)}`}
      avatar={<HandCoins />}
      subtitle={`Komisi staf sampai ${until} yang belum pernah dibayar`}
      meta={[b.state === "paid" && b.paid_at && `Dibayar ${day(b.paid_at)} · ${METHOD[b.paid_method ?? "transfer"]}`, b.state !== "paid" && b.pay_on && `Tanggal bayar ${day(b.pay_on)}${overdue(b) ? ", sudah lewat" : ""}`, d.d.role === "auditor" && "Mode baca"].filter(Boolean).join(" · ") || undefined}
      status={{ tone: BATCH[b.state][1], label: BATCH[b.state][0] }}
      secondary={[{ label: "Aturan Komisi", href: "/komisi/aturan", icon: <Percent aria-hidden="true" /> }, ...(b.state === "draft" ? [] : [{ label: "Ekspor per penerima (CSV)", href: `/komisi/batch/${b.id}/ekspor`, icon: <Download aria-hidden="true" />, download: true }])]}
      sections={[
        ...(step ? [{ id: "aksi", label: "Langkah berikutnya", content: step }] : []),
        lines.length > 0
          ? { id: "penerima", label: `Penerima (${lines.length})`, bare: true, content: <DataTable caption="Penerima komisi" from={cols.length > 3 ? "64em" : "48em"} rows={lines} rowKey={(l) => l.staff_id} columns={cols} /> }
          : { id: "penerima", label: "Penerima", content: <p className={muted}>{b.state === "draft"
            ? "Belum ada komisi untuk batch ini."
            : "Tidak ada komisi di batch ini."}</p> },
        ...(branches.length > 1 ? [{ id: "cabang", label: "Per cabang", bare: true, content: <DataTable caption="Batch per cabang" from="48em" rows={branches} rowKey={(x) => x.branch} columns={byBranch(branches)} /> }] : []),
      ]}
    >
      {sp.ekspor === "batas" && <FormNotice answer={{ error: LIMIT_REACHED }} />}
      {sp.diajukan === "1" && b.state !== "draft" && <SuccessNotice message="Batch diajukan. Owner menyetujuinya di Persetujuan." />}
      {preview.length > 0 && <p className={muted}>Angka sementara, masih bisa berubah sampai batch diajukan.</p>}
      {lines.some((l) => Number(l.recovered) > 0) && <p className={muted}>{HALF}</p>}
      {lines.length > 0 && lines.every((l) => l.withheld === null || l.withheld === undefined) && <p className={muted}>Angka di sini sebelum pajak penghasilan.</p>}
      {sp.dibayar === "1" && b.state === "paid" && <SuccessNotice message="Batch ditandai dibayar." />}
    </DetailPage>
  );
}

export default function BatchPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<ListPage title="Batch Komisi" state={{ kind: "loading" }}><LoadingList /></ListPage>}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}
