// The paper of the cashier at receipt width, like the printed slip (print rules in globals.css on data-print="struk"): a receipt and Kartu Sisa Paket. One <pre>
// of plain lines (phrasing content only: block spans); an empty line is a rule, an amount at the end of a line stands in a right-aligned money column.
// "<label>  Rp585.000" or "Total dibayar Rp333.000": a line with exactly one amount, at its end (a methods line
// "Tunai Rp200.000, EDC Rp133.000" stays as text).
import type { ReactNode } from "react";

const MONEY_TAIL = /^(.*?)\s+(Rp[\d.]+)$/;
const oneAmount = (l: string) => (l.match(/Rp[\d.]+/g) ?? []).length === 1;

export function Slip({ lines, width, label, paperOnly = false, children }: { children?: ReactNode; lines: string[]; /** not drawn on the screen: the page says the same */ paperOnly?: boolean; width?: "58" | "80"; label: string }) {
  return (
    <section aria-label={label} data-print="struk" data-lebar={width} className={`${paperOnly ? "hidden print:block " : ""}w-full max-w-sm min-w-0 self-start rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px]`}>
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
      {children}
    </section>
  );
}
