// One commission batch (UX-16): per-recipient lines with contribution types, gross, adjustments, carry-forward in/out and net payable;
// Ajukan Persetujuan (finance, after the closing day), Setujui Batch in Persetujuan (owner, not the requester), Tandai Dibayar (finance),
// Ekspor per penerima (CSV, once submitted). No patient data on this page (each name opens /rincian/[staf], which shows the record number).
import { cn } from "cn";
import { Banknote, Download, HandCoins, ListChecks, Percent, ReceiptText } from "lucide-react";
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
import { Notice } from "../../../../../components/ui/notice";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import type { BatchBranch, BatchLine, TaxCorrection } from "../../../../../modules/commission/commission";
import { LIMIT_REACHED } from "../../../keuangan/export-refusal";
import { BATCH_READERS, loadBatch } from "../../data";
import { MarkPaidForm, SubmitBatchForm } from "../../forms";
import { SETTLED } from "../../slip-rows";
import { BATCH, closes, day, HALF, METHOD, month, overdue, rp, TYPE } from "../../labels";

export const metadata: Metadata = { title: "Batch Komisi" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const BACK = { label: "Rekap Komisi", href: "/komisi" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const sum = (lines: BatchLine[], of: (l: BatchLine) => number) => lines.reduce((s, l) => s + of(l), 0);
// The amounts of a line in the order they add up. Since 0269: komisi + penurunan + potongan utang lama = dibayarkan, and beside it what is still owed.
// A batch from before it: komisi + penyesuaian + bawaan bulan lalu (shown negative) + dibawa ke bulan berikutnya = dibayarkan. A part that is zero for every recipient has no column, and without any part the commission is the payment, so it stands once.
// batchId: every recipient links to their per-person breakdown (/komisi/batch/<id>/rincian/<staff>); the slip stands one step further when paid. With tax recorded the payment is shown before tax, the tax and what was received.
function columns(lines: BatchLine[], batchId: string): [DataColumn<BatchLine>, ...DataColumn<BatchLine>[]] {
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
    { id: "penerima", label: "Penerima", cell: (l) => <PersonCell name={l.staff} staffId={l.staff_id} href={`/komisi/batch/${batchId}/rincian/${l.staff_id}`} detail="Lihat rincian" /> },
    { id: "jenis", label: "Jenis kontribusi", cell: (l) => l.types.map((t) => TYPE[t]).join(", ") || (now ? "Belum ada komisi bulan ini" : "Bawaan dari bulan sebelumnya") },
    ...(parts.length > 0 ? [{ id: "komisi", label: "Komisi", numeric: true, cell: (l: BatchLine) => rp(Number(l.gross)), total: rp(sum(lines, (l) => Number(l.gross))) }] : []),
    ...parts,
    { id: "dibayarkan", label: taxed ? "Sebelum pajak" : "Dibayarkan", numeric: true, cell: (l) => <span className="font-semibold">{rp(Number(l.net_payable))}</span>, total: rp(sum(lines, (l) => Number(l.net_payable))) },
    ...(taxed ? [{ id: "pajak", label: "Pajak dipotong", numeric: true, cell: (l: BatchLine) => rp(less(l.withheld ?? 0)), total: rp(less(sum(lines, (l) => Number(l.withheld ?? 0)))) },
      { id: "diterima", label: "Diterima", numeric: true, cell: (l: BatchLine) => rp(Number(l.net_payable) - Number(l.withheld ?? 0)), total: rp(sum(lines, (l) => Number(l.net_payable) - Number(l.withheld ?? 0))) },
      ...part("koreksi-pajak", "Koreksi pajak", (l) => less(l.tax_corrected ?? 0))] : []),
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
// 0349: every correction of the tax of a paid batch, newest first
const corrections: [DataColumn<TaxCorrection>, ...DataColumn<TaxCorrection>[]] = [
  { id: "orang", label: "Penerima", cell: (x) => x.staff }, { id: "tanggal", label: "Dicatat", cell: (x) => `${day(x.on)} · ${x.by}` }, { id: "alasan", label: "Alasan", cell: (x) => x.reason },
  { id: "selisih", label: "Selisihnya", cell: (x) => SETTLED[x.method](Number(x.amount) > 0) }, { id: "nilai", label: "Pajak", numeric: true, cell: (x) => `${Number(x.amount) > 0 ? "+" : ""}${rp(Number(x.amount))}` },
  { id: "menjadi", label: "Menjadi", numeric: true, cell: (x) => rp(Number(x.withheld_after)) },
];
// Question 49 (PP 36/2021 Pasal 63(3), 65): of an employee all deductions of one payment together stay within half, also those in payroll, and a debt needs a
// written agreement. set_off (the same money earned again) can bring the batch itself above half; it is said by name, never changed here.
const over = (l: BatchLine) => 2 * Number(l.recovered) > Number(l.gross) - Number(l.lowered);
function DebtNotes({ lines, debt }: { lines: BatchLine[]; debt: { employees: string[]; missing: string[] } }) {
  if (debt.employees.length === 0) return null;
  const names = (ids: string[]) => lines.filter((l) => ids.includes(l.staff_id)).map((l) => l.staff).join(", ");
  const high = debt.employees.filter((id) => lines.some((l) => l.staff_id === id && over(l)));
  return (
    <Notice tone="todo" role="region" aria-label="Potongan utang pegawai">
      <div className="grid min-w-0 gap-1 font-normal text-foreground">
        <p className="m-0">Untuk pegawai, semua potongan sekali bayar paling banyak setengah upahnya. Potongan lewat gaji ikut dihitung.</p>
        {debt.missing.length > 0 && <p className="m-0"><strong className="font-medium">Kesepakatan tertulis belum dicatat: </strong>{`${names(debt.missing)}. Owner atau Admin Pusat mencatatnya di Staf, bagian Status Kerja.`}</p>}
        {high.length > 0 && <p className="m-0"><strong className="font-medium">Potongan lebih dari setengah: </strong>{`${names(high)}, karena komisi yang sama dihitung ulang bulan ini. Jangan potong lagi lewat gaji.`}</p>}
      </div>
    </Notice>
  );
}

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
  const cols = columns(lines, b.id); // with the parts of the amount a table needs 896 px, or Dibayarkan (the last column) is out of view
  // What happens next and by whom. "Langkah berikutnya", not "Tindakan": in this app "Tindakan" is a treatment.
  const step = d.d.can_submit ? <SubmitBatchForm ctx={d.ctx} batch={b.id} seen={d.d.seen ?? ""} payOn={sum(lines, (l) => Number(l.net_payable)) > 0 ? d.d.window : null} />
    : d.d.can_pay && d.sheet && d.sheet.state !== "paid" // 0500: paid with the sheet, never beside it
      ? <Link href={`/staf/bayaran?bulan=${d.sheet.period}`} className={cn(buttonVariants(), "justify-self-start no-underline")}><Banknote aria-hidden="true" />Bayar dari Rekap Bayaran</Link>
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
  const waits = !step || d.d.can_submit || d.d.can_pay || (b.state === "pending_approval" && d.d.can_approve && !b.submitted_by_me) ? null : step; // only a sentence: no card for it
  const notes = [preview.length > 0 && "Angka sementara, masih bisa berubah sampai batch diajukan.", lines.some((l) => Number(l.recovered) > 0) && HALF,
    lines.length > 0 && lines.every((l) => l.withheld === null || l.withheld === undefined) && "Angka di sini sebelum pajak penghasilan."].filter(Boolean).join(" ");
  return (
    <DetailPage
      back={BACK}
      title={`Batch ${month(b.period)}`}
      avatar={<HandCoins />}
      subtitle={b.state === "paid" ? `Komisi staf sampai ${until}` : `Komisi staf sampai ${until} yang belum pernah dibayar`}
      meta={[b.state === "paid" && b.paid_at && `Dibayar ${day(b.paid_at)} · ${METHOD[b.paid_method ?? "transfer"]}`, b.state !== "paid" && b.pay_on && `Tanggal bayar ${day(b.pay_on)}${overdue(b) ? ", sudah lewat" : ""}`, d.d.role === "auditor" && "Mode baca"].filter(Boolean).join(" · ") || undefined}
      status={{ tone: BATCH[b.state][1], label: BATCH[b.state][0] }}
      secondary={[{ label: "Aturan Komisi", href: "/komisi/aturan", icon: <Percent aria-hidden="true" /> }, ...(b.state === "draft" ? [] : [{ label: "Ekspor per penerima (CSV)", href: `/komisi/batch/${b.id}/ekspor`, icon: <Download aria-hidden="true" />, download: true }]),
        ...(d.d.can_correct_tax ? [{ label: "Koreksi Pajak", href: `/komisi/batch/${b.id}/koreksi-pajak`, icon: <ReceiptText aria-hidden="true" /> }] : [])]}
      sections={[
        // beside a short table; a table with the parts of the amount needs the whole row
        ...(step && !waits ? [{ id: "aksi", label: "Langkah berikutnya", side: cols.length <= 5, content: step }] : []),
        lines.length > 0
          ? { id: "penerima", label: `Penerima (${lines.length})`, table: true, content: <DataTable caption="Penerima komisi" from={cols.length > 3 ? "64em" : "48em"} rows={lines} rowKey={(l) => l.staff_id} columns={cols} /> }
          : { id: "penerima", label: "Penerima", content: <p className={muted}>{b.state === "draft"
            ? "Belum ada komisi untuk batch ini."
            : "Tidak ada komisi di batch ini."}</p> },
        ...(branches.length > 1 ? [{ id: "cabang", label: "Per cabang", table: true, content: <DataTable caption="Batch per cabang" from="48em" rows={branches} rowKey={(x) => x.branch} columns={byBranch(branches)} /> }] : []),
        ...((d.d.tax_corrections ?? []).length > 0 ? [{ id: "koreksi", label: "Koreksi pajak", table: true, content: <DataTable caption="Koreksi pajak" from="48em" rows={d.d.tax_corrections!} rowKey={(x) => x.id} columns={corrections} /> }] : []),
      ]}
    >
      {sp.ekspor === "batas" && <FormNotice answer={{ error: LIMIT_REACHED }} />}
      {sp.diajukan === "1" && b.state !== "draft" && <SuccessNotice message="Batch diajukan. Owner menyetujuinya di Persetujuan." />}
      {waits}
      {d.debt && b.state !== "paid" && <DebtNotes lines={lines} debt={d.debt} />}
      {notes && <p className={cn(muted, "max-w-[70ch]")}>{notes}</p>}
      {sp.koreksi === "1" && (d.d.tax_corrections ?? []).length > 0 && <SuccessNotice message="Koreksi dicatat. Slip orang itu sudah memuatnya. Perbaiki juga bukti potongnya di Coretax." />}
      {sp.dibayar === "1" && b.state === "paid" && <SuccessNotice message="Batch ditandai dibayar." />}
    </DetailPage>
  );
}

export default function BatchPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><LoadingList label="Memuat batch komisi" record /></main>}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}
