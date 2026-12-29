// Kasir ▸ Struk (BILL-19): the frozen receipt as rendered at payment (no clinical content), Buka PDF Struk and browser print on a
// thermal roll (HYG-AUDIT-36: ?lebar=58|80 forces the slip width; print rules in globals.css on data-print="struk"). The
// auditor's copy has the patient masked. The screen reads the stored body (receiptLines: the same display rules as the
// PDF); an amount at the end of a line goes to a right-aligned money column.
import type { Metadata } from "next";
import { Ban, FileText, PencilLine, ReceiptText, TicketCheck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../../active-zone";
import { FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { loadReceipt } from "../../data";
import { MoneyText } from "../../../money-text";
import { NotOkState, pair } from "../../frame";
import { PAYERS, rp, TENDER, when } from "../../labels";
import { VisitNextCard } from "../../visit-next-card";
import { receiptLines } from "../body";
import { Slip } from "../slip";
import { SurveyCode } from "../survey-code";
import { cancelLines, changeLines, correctionLines, noProof, simulatedLines, tenderName } from "../correction";
import { PrinterHelp, PrintOnce, PrintReceipt } from "./print";

export const metadata: Metadata = { title: "Struk · Kasir" };

type Props = { params: Promise<{ receiptId: string }>; searchParams: Promise<{ lebar?: string | string[]; dari?: string | string[]; pasien?: string | string[]; cetak?: string | string[] }> };

async function Body({ params, searchParams }: Props) {
  const { receiptId } = await params;
  const { lebar, dari, pasien, cetak } = await searchParams; // dari, pasien: the receivable or the Paket & Saldo this receipt was opened from; cetak: "Cetak Struk" in the payment answer (print-slip.tsx)
  const width = lebar === "58" || lebar === "80" ? lebar : undefined;
  const d = await loadReceipt(receiptId);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Struk" missing="Struk tidak ditemukan di cabang ini." />;
  const r = d.r;
  const lines = [...cancelLines(r, tz), ...receiptLines(r.body, noProof(r)), ...simulatedLines(r), ...changeLines(r), ...correctionLines(r, tz)];
  const owes = PAYERS.has(d.role) && d.owes > 0 && !!r.invoice_id;
  const gone = r.cancel?.state === "approved", asked = r.cancel?.state === "pending";
  const cash = r.payments.filter((x) => !r.is_simulated && x.method === "cash" && (x.change ?? 0) > 0);
  const change = cash.reduce((t, x) => t + x.change!, 0);
  return (
    <>
      <PageTitle title={`Struk ${r.number}`} back={typeof dari === "string" && /^[0-9a-f-]{36}$/i.test(dari) ? { label: "Piutang", href: `/piutang/${dari}` } : typeof pasien === "string" && /^[0-9a-f-]{36}$/i.test(pasien) ? { label: "Paket & Saldo", href: `/kasir/paket-saldo/${pasien}` } : { label: "Kasir", href: "/kasir" }}
        subtitle={[rp(r.total), change > 0 && `Kembalian ${rp(change)}`, when(r.issued_at, tz)].filter(Boolean).join(" · ")}
        status={gone ? { tone: "danger", label: "Dibatalkan" } : asked ? { tone: "warning", label: "Pembatalan menunggu" } : undefined}
        actionSlot={(
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <a href={`/kasir/struk/${r.id}/pdf`} className={`${buttonVariants({ variant: "outline" })} no-underline`}><FileText aria-hidden="true" /> Buka PDF Struk</a>
            <PrintReceipt second={owes} />
          </div>
        )} />
      {cetak === "1" && <PrintOnce />}
      {/* A direct child of <main>: the print rules count on it. */}
      <Slip lines={lines} width={width} label="Isi struk">{d.survey && !gone && <SurveyCode url={d.survey} />}</Slip>
      {/* One path (N01): what is left to pay, else the visit's next step. Not part of the printed slip. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 print:hidden">
        <FormSection title="Pembayaran" stacked>
          {r.is_simulated && <p role="note" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning [overflow-wrap:anywhere]">Ini pembayaran simulasi. Uangnya belum diterima, jadi sisa tagihan tidak berkurang.</p>}
          <dl className="m-0 grid min-w-0 gap-2 text-sm tabular-nums">
            {r.payments.map((x) => <div key={x.seq} className={pair}><dt className="text-muted-foreground">{TENDER[x.method]}{x.first_method && ` (dikoreksi dari ${tenderName(x.first_method)})`}</dt><dd className="m-0 font-medium">{rp(x.amount)}</dd></div>)}
            {cash.map((x) => <div key={`tunai-${x.seq}`} className={pair}><dt className="text-muted-foreground">Uang diterima</dt><dd className="m-0 font-medium">{rp(x.amount + x.change!)}</dd></div>)}
            {change > 0 && <div className={pair}><dt className="text-muted-foreground">Kembalian</dt><dd className="m-0 font-medium">{rp(change)}</dd></div>}
            {owes && <div className={`${pair} border-t border-border pt-3`}><dt className="font-medium">Sisa tagihan</dt><dd className="m-0 text-lg font-bold">{rp(d.owes)}</dd></div>}
          </dl>
          {r.invoice_id && <Link href={`/kasir/${r.invoice_id}`} className={`${buttonVariants({ variant: owes ? "default" : "outline" })} justify-self-start no-underline`}>{owes ? `Terima Sisa ${rp(d.owes)}` : <><ReceiptText aria-hidden="true" />Lihat Tagihan</>}</Link>}
          {d.card && !gone && <Link href={`/kasir/paket-saldo/${d.card}/kartu`} prefetch={false} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`}><TicketCheck aria-hidden="true" />Kartu Sisa Paket</Link>}
          {d.role !== "auditor" && !r.is_simulated && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {!gone && <Link href={`/kasir/struk/${r.id}/koreksi`} prefetch={false} className={`${buttonVariants({ variant: "ghost", size: "sm" })} no-underline`}><PencilLine aria-hidden="true" />Salah Metode?</Link>}
              {r.invoice_id && <Link href={`/kasir/struk/${r.id}/batal`} prefetch={false} className={`${buttonVariants({ variant: "ghost", size: "sm" })} no-underline`}><Ban aria-hidden="true" />{gone || asked ? "Lihat Pembatalan" : "Batalkan Pembayaran"}</Link>}
            </div>
          )}
          {r.invoice_id && PAYERS.has(d.role) && !r.is_simulated && !gone && <Suspense fallback={null}><MoneyText invoice={r.invoice_id} receipt={{ number: r.number, paid: Number(r.total), owed: d.owes, at: when(r.issued_at, tz) }} /></Suspense>}
        </FormSection>
        {PAYERS.has(d.role) && d.next && <VisitNextCard ctx={d.ctx} next={d.next} />}
        <PrinterHelp />
      </div>
    </>
  );
}

export default function StrukPage({ params, searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:has-[>[data-print=struk]]:grid-cols-2 @t2/page:[&>[data-slot=page-header]]:col-span-full @t3/page:has-[>[data-print=struk]]:grid-cols-[24rem_minmax(0,1fr)]">
      <Suspense fallback={<LoadingList rows={3} />}><Body params={params} searchParams={searchParams} /></Suspense>
    </main>
  );
}
