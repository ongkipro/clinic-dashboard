// The table of Laba per Cabang: the lines of a result down, branches or months across. The name of a line stays in view while the columns move under it. Below t3 each
// column is a card of its own, so nobody reads a number a screen away from its branch.
import { cn } from "cn";
import Link from "next/link";
import type { Line } from "../../../../modules/reporting/profit";

export type Col = { id: string; label: string; note?: string; href?: string; /** the kinds nobody recorded in this column */ gaps?: readonly string[]; total?: boolean };
const NONE = "Belum dicatat";
const HEAD = "bg-card px-3 py-2 text-sm font-medium leading-5 text-foreground";

export function ProfitTable({ caption, columns, lines, show, tight }: { caption: string; columns: Col[]; lines: Line[]; show: (n: number) => string; tight?: boolean }) {
  const off = (l: Line, i: number) => !!columns[i].gaps?.includes(l.id);
  const value = (l: Line, i: number) => (off(l, i) ? (tight ? "-" : NONE) : l.values[i] === 0 && l.look === "line" ? "-" : show(l.values[i]));
  const ink = (l: Line, i: number) => cn(l.look === "head" && "font-semibold", l.look === "sum" && "font-medium", l.look !== "line" && l.values[i] < 0 && "text-destructive", (off(l, i) || (l.look === "line" && l.values[i] === 0)) && "text-muted-foreground");
  const name = (c: Col) => <>{c.href ? <Link href={c.href} prefetch={false} className="text-inherit underline decoration-border underline-offset-4 hover:decoration-current">{c.label}</Link> : c.label}{c.note && <span className="block text-xs font-normal text-muted-foreground">{c.note}</span>}</>;
  return (
    <>
      <div tabIndex={0} role="region" aria-label={caption} className="hidden min-w-0 overflow-x-auto rounded-[var(--radius-group)] border border-border bg-card focus-visible:outline-2 focus-visible:outline-ring @t3/page:block print:block print:overflow-visible">
        <table className={cn("w-full border-collapse", tight ? "text-xs" : "text-sm")}>
          <caption className="sr-only">{caption}</caption>
          <thead><tr className="border-b border-border">
            <th scope="col" className={cn(HEAD, "sticky left-0 z-[1] text-left")}><span className="sr-only">Baris</span></th>
            {columns.map((c) => <th key={c.id} scope="col" className={cn(HEAD, "text-right align-bottom", tight && "px-2 text-xs whitespace-nowrap", c.total && "border-l border-border")}>{name(c)}</th>)}
          </tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className={cn("border-b border-border last:border-b-0", l.look === "head" && "bg-muted")}>
                <th scope="row" className={cn("sticky left-0 z-[1] px-3 text-left [overflow-wrap:anywhere]", l.look === "head" ? "bg-muted" : "bg-card", tight ? "min-w-36 max-w-48 py-2" : "min-w-44 py-2.5", l.look === "line" ? "pl-6 font-normal" : "font-semibold")}>{l.label}</th>
                {l.values.map((_, i) => <td key={columns[i].id} className={cn("whitespace-nowrap text-right tabular-nums", tight ? "px-2 py-2" : "px-3 py-2.5", columns[i].total && "border-l border-border", ink(l, i))}>{value(l, i)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label={caption} className="m-0 grid min-w-0 list-none gap-3 p-0 @t3/page:hidden print:hidden">
        {(tight ? [...columns].reverse() : columns).map((c) => {
          const i = columns.indexOf(c);
          const shown = lines.filter((l) => (tight ? l.look !== "line" : l.look !== "line" || l.values[i] !== 0 || off(l, i)));
          return (
            <li key={c.id} className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4">
              <h3 className="m-0 text-base font-semibold">{name(c)}</h3>
              <dl className="m-0 grid min-w-0 gap-1.5 text-sm">
                {shown.map((l) => <div key={l.id} className={cn("flex min-w-0 flex-wrap items-baseline justify-between gap-x-3", l.look !== "line" && "border-t border-border pt-1.5")}><dt className={cn("min-w-0 [overflow-wrap:anywhere]", l.look === "line" ? "text-muted-foreground" : "font-medium")}>{l.label}</dt><dd className={cn("m-0 ml-auto tabular-nums", ink(l, i))}>{value(l, i)}</dd></div>)}
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}
