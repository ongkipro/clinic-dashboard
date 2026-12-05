// Kasir ▸ Struk (BILL-19): the frozen receipt as rendered at payment (no clinical content), Cetak (PDF) and browser print on a
// thermal roll (HYG-AUDIT-36: ?lebar=58|80 forces the slip width; print rules in globals.css on data-print="struk"). The
// auditor's copy has the patient masked. The screen reads the stored body (receiptLines: the same display rules as the
// PDF); an amount at the end of a line goes to a right-aligned money column.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList } from "../../../../../components/ui/states";
import { loadReceipt } from "../../data";
import { Main, muted, NotOkState } from "../../frame";
import { receiptLines } from "../body";
import { PrintReceipt } from "./print";

export const metadata: Metadata = { title: "Struk — Kasir — Clinic Dashboard" };
// "<label>  Rp585.000" or "Total dibayar Rp333.000": a line with exactly one amount, at its end (a methods line
// "Tunai Rp200.000, EDC Rp133.000" stays as text).
const MONEY_TAIL = /^(.*?)\s+(Rp[\d.]+)$/;
const oneAmount = (l: string) => (l.match(/Rp[\d.]+/g) ?? []).length === 1;

type Props = { params: Promise<{ receiptId: string }>; searchParams: Promise<{ lebar?: string | string[] }> };

async function Body({ params, searchParams }: Props) {
  const { receiptId } = await params;
  const { lebar } = await searchParams;
  const width = lebar === "58" || lebar === "80" ? lebar : undefined;
  const d = await loadReceipt(receiptId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Struk" />;
  const r = d.r;
  const lines = receiptLines(r.body);
  return (
    <>
      <PageTitle title={`Struk ${r.number}`} />
      {/* The preview at receipt width, like the printed slip. Still one <pre> of the frozen text (phrasing content only: block spans). */}
      <section aria-label="Isi struk" data-print="struk" data-lebar={width} className="w-full max-w-sm min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        <pre className="m-0 whitespace-normal font-[inherit] text-sm">
          {lines.map((l, i) => {
            if (!l.trim()) return <span key={i} aria-hidden="true" className="my-1.5 block border-t border-[var(--separator)]" />;
            const money = oneAmount(l) ? MONEY_TAIL.exec(l) : null;
            const total = /^Total\b/i.test(l.trim());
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
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <a href={`/kasir/struk/${r.id}/pdf`} className={`${buttonVariants({ variant: "default" })} no-underline`}>Cetak Struk</a>
        <PrintReceipt />
        {r.invoice_id && <Link href={`/kasir/${r.invoice_id}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Lihat Tagihan</Link>}
      </div>
      <p className={muted}>Kirim struk lewat WhatsApp belum tersedia di Kasir.</p>
    </>
  );
}

export default function StrukPage({ params, searchParams }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body params={params} searchParams={searchParams} /></Suspense></Main>;
}
