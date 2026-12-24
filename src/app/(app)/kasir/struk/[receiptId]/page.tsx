// Kasir ▸ Struk (BILL-19): the frozen receipt as rendered at payment (no clinical content), Buka PDF Struk and browser print on a
// thermal roll (HYG-AUDIT-36: ?lebar=58|80 forces the slip width; print rules in globals.css on data-print="struk"). The
// auditor's copy has the patient masked. The screen reads the stored body (receiptLines: the same display rules as the
// PDF); an amount at the end of a line goes to a right-aligned money column.
import type { Metadata } from "next";
import { FileText, PencilLine, ReceiptText } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { loadReceipt } from "../../data";
import { NotOkState, pair } from "../../frame";
import { PAYERS, rp, TENDER, when } from "../../labels";
import { VisitNextCard } from "../../visit-next-card";
import { receiptLines } from "../body";
import { correctionLines, tenderName } from "../correction";
import { PrinterHelp, PrintOnce, PrintReceipt } from "./print";

export const metadata: Metadata = { title: "Struk · Kasir" };
// "<label>  Rp585.000" or "Total dibayar Rp333.000": a line with exactly one amount, at its end (a methods line
// "Tunai Rp200.000, EDC Rp133.000" stays as text).
const MONEY_TAIL = /^(.*?)\s+(Rp[\d.]+)$/;
const oneAmount = (l: string) => (l.match(/Rp[\d.]+/g) ?? []).length === 1;

type Props = { params: Promise<{ receiptId: string }>; searchParams: Promise<{ lebar?: string | string[]; dari?: string | string[]; cetak?: string | string[] }> };

async function Body({ params, searchParams }: Props) {
  const { receiptId } = await params;
  const { lebar, dari, cetak } = await searchParams; // dari: the receivable this receipt was opened from; cetak: "Cetak Struk" in the payment answer (print-slip.tsx)
  const width = lebar === "58" || lebar === "80" ? lebar : undefined;
  const d = await loadReceipt(receiptId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Struk" missing="Struk tidak ditemukan di cabang ini." />;
  const r = d.r;
  const lines = [...receiptLines(r.body), ...correctionLines(r)];
  const owes = PAYERS.has(d.role) && d.owes > 0 && !!r.invoice_id;
  const change = r.payments.reduce((t, x) => t + (x.change ?? 0), 0);
  return (
    <>
      <PageTitle title={`Struk ${r.number}`} back={typeof dari === "string" && /^[0-9a-f-]{36}$/i.test(dari) ? { label: "Piutang", href: `/piutang/${dari}` } : { label: "Kasir", href: "/kasir" }}
        subtitle={[rp(r.total), change > 0 && `Kembalian ${rp(change)}`, when(r.issued_at)].filter(Boolean).join(" · ")}
        actionSlot={(
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <a href={`/kasir/struk/${r.id}/pdf`} className={`${buttonVariants({ variant: "outline" })} no-underline`}><FileText aria-hidden="true" /> Buka PDF Struk</a>
            <PrintReceipt second={owes} />
          </div>
        )} />
      {cetak === "1" && <PrintOnce />}
      {/* The preview at receipt width, like the printed slip, beside what comes after it. A direct child of <main>: the print rules count on it. Still one <pre> of the frozen text (phrasing content only: block spans). */}
      <section aria-label="Isi struk" data-print="struk" data-lebar={width} className="w-full max-w-sm min-w-0 self-start rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px]">
        <pre className="m-0 whitespace-normal font-[inherit] text-sm">
          {lines.map((l, i) => {
            if (!l.trim()) return <span key={i} aria-hidden="true" className="my-1.5 block border-t border-[var(--separator)]" />;
            const money = oneAmount(l) ? MONEY_TAIL.exec(l) : null;
            const total = /^(Total|Dibayar sekarang)\b/i.test(l.trim());
            if (money) {
              // Inline-block columns (not flex): the line still reads as one sentence ("Total dibayar Rp333.000") to copy and to text checks.
              // The label keeps at least 8rem (HYG-AUDIT-70): with 200 % text the amount wraps under it instead of squeezing it.
              return (
                <span key={i} className={`block min-w-0 ${total ? "font-semibold" : ""}`}>
                  <span className="inline-block w-[calc(100%-8rem)] min-w-[min(100%,8rem)] align-top [overflow-wrap:anywhere]">{money[1]}</span>{" "}
                  <span className="inline-block w-[7.5rem] text-right align-top tabular-nums">{money[2]}</span>
                </span>
              );
            }
            return <span key={i} className={`block [overflow-wrap:anywhere] ${i === 0 ? "font-semibold" : ""}`}>{l}</span>;
          })}
        </pre>
      </section>
      {/* One path (N01): what is left to pay, else the visit's next step. Not part of the printed slip. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 print:hidden">
        <FormSection title="Pembayaran" stacked>
          <dl className="m-0 grid min-w-0 gap-2 text-sm tabular-nums">
            {r.payments.map((x) => <div key={x.seq} className={pair}><dt className="text-muted-foreground">{TENDER[x.method]}{x.first_method && ` (dikoreksi dari ${tenderName(x.first_method)})`}</dt><dd className="m-0 font-medium">{rp(x.amount)}</dd></div>)}
            {change > 0 && <div className={pair}><dt className="text-muted-foreground">Kembalian</dt><dd className="m-0 font-medium">{rp(change)}</dd></div>}
            {owes && <div className={`${pair} border-t border-border pt-3`}><dt className="font-medium">Sisa tagihan</dt><dd className="m-0 text-lg font-bold">{rp(d.owes)}</dd></div>}
          </dl>
          {r.invoice_id && <Link href={`/kasir/${r.invoice_id}`} className={`${buttonVariants({ variant: owes ? "default" : "outline" })} justify-self-start no-underline`}>{owes ? `Terima Sisa ${rp(d.owes)}` : <><ReceiptText aria-hidden="true" />Lihat Tagihan</>}</Link>}
          {d.role !== "auditor" && !r.is_simulated && <Link href={`/kasir/struk/${r.id}/koreksi`} prefetch={false} className={`${buttonVariants({ variant: "ghost", size: "sm" })} justify-self-start no-underline`}><PencilLine aria-hidden="true" />Salah Metode?</Link>}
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
