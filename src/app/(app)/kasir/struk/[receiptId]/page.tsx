// Kasir ▸ Struk (BILL-19): the frozen receipt as rendered at payment (no clinical content), Buka PDF Struk and browser print on a
// thermal roll (HYG-AUDIT-36: ?lebar=58|80 forces the slip width; print rules in globals.css on data-print="struk"). The
// auditor's copy has the patient masked. The screen reads the stored body (receiptLines: the same display rules as the
// PDF); an amount at the end of a line goes to a right-aligned money column.
import type { Metadata } from "next";
import { FileText, ReceiptText } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { loadReceipt } from "../../data";
import { Main, NotOkState } from "../../frame";
import { PAYERS, rp, when } from "../../labels";
import { VisitNextCard } from "../../visit-next-card";
import { receiptLines } from "../body";
import { PrintReceipt } from "./print";

export const metadata: Metadata = { title: "Struk — Kasir — Clinic Dashboard" };
// "<label>  Rp585.000" or "Total dibayar Rp333.000": a line with exactly one amount, at its end (a methods line
// "Tunai Rp200.000, EDC Rp133.000" stays as text).
const MONEY_TAIL = /^(.*?)\s+(Rp[\d.]+)$/;
const oneAmount = (l: string) => (l.match(/Rp[\d.]+/g) ?? []).length === 1;

type Props = { params: Promise<{ receiptId: string }>; searchParams: Promise<{ lebar?: string | string[]; dari?: string | string[] }> };

async function Body({ params, searchParams }: Props) {
  const { receiptId } = await params;
  const { lebar, dari } = await searchParams; // dari: the receivable this receipt was opened from
  const width = lebar === "58" || lebar === "80" ? lebar : undefined;
  const d = await loadReceipt(receiptId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Struk" missing="Struk tidak ditemukan di cabang ini." />;
  const r = d.r;
  const lines = receiptLines(r.body);
  const owes = PAYERS.has(d.role) && d.owes > 0 && !!r.invoice_id;
  const change = r.payments.reduce((t, x) => t + (x.change ?? 0), 0);
  return (
    <>
      <PageTitle title={`Struk ${r.number}`} back={typeof dari === "string" && /^[0-9a-f-]{36}$/i.test(dari) ? { label: "Piutang", href: `/piutang/${dari}` } : { label: "Kasir", href: "/kasir" }}
        subtitle={[rp(r.total), change > 0 && `Kembalian ${rp(change)}`, when(r.issued_at)].filter(Boolean).join(" · ")}
        secondary={r.invoice_id ? [{ label: "Lihat Tagihan", href: `/kasir/${r.invoice_id}`, icon: <ReceiptText aria-hidden="true" /> }] : []}
        actionSlot={(
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <a href={`/kasir/struk/${r.id}/pdf`} className={`${buttonVariants({ variant: "outline" })} no-underline`}><FileText aria-hidden="true" /> Buka PDF Struk</a>
            <PrintReceipt second={owes} />
          </div>
        )} />
      {/* The preview at receipt width, like the printed slip. Still one <pre> of the frozen text (phrasing content only: block spans). */}
      <section aria-label="Isi struk" data-print="struk" data-lebar={width} className="mx-auto w-full max-w-sm min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px]">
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
      {PAYERS.has(d.role) && (d.owes > 0 || d.next) && (
        <div className="mx-auto grid w-full max-w-sm min-w-0 gap-4 print:hidden">
          {owes && <Link href={`/kasir/${r.invoice_id}`} className={`${buttonVariants({ variant: "default" })} no-underline`}>{`Terima Sisa ${rp(d.owes)}`}</Link>}
          {d.next && <VisitNextCard ctx={d.ctx} next={d.next} />}
        </div>
      )}
    </>
  );
}

export default function StrukPage({ params, searchParams }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body params={params} searchParams={searchParams} /></Suspense></Main>;
}
