// Bulan (FF-1): the number of appointments of each day, a press opens the day. A closed day is grey and says why.
import { cn } from "cn";
import Link from "next/link";
import type { DayCount } from "../../../modules/scheduling/board/board";
import { dayTitle } from "./labels";

const HEADS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
export function Month({ days, month, today, href }: { days: DayCount[]; /** "YYYY-MM" */ month: string; today: string; href: (date: string) => string }) {
  return (
    <div className="grid min-w-0 grid-cols-7 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card">
      {HEADS.map((x) => <div key={x} aria-hidden="true" className="border-b border-border bg-muted/30 px-1 py-1.5 text-center text-xs text-muted-foreground @t3/page:text-sm"><span className="@t3/page:hidden">{x.slice(0, 3)}</span><span className="hidden @t3/page:inline">{x}</span></div>)}
      {days.map((d, i) => {
        const other = !d.date.startsWith(month);
        const now = d.date === today;
        return (
          <Link key={d.date} href={href(d.date)} prefetch={false} aria-current={now ? "date" : undefined}
            className={cn("group/day grid min-h-16 min-w-0 content-start gap-0.5 border-border p-1.5 text-foreground no-underline hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-pressed @t2/page:min-h-20 @t3/page:min-h-24 @t3/page:p-2.5", i >= 7 && "border-t", i % 7 > 0 && "border-l", (d.closed || other) && "bg-muted/60")}>
            <span className="sr-only">{dayTitle(d.date)}</span>
            <span aria-hidden="true" className={cn("tabular justify-self-start text-sm leading-7", now ? "inline-grid min-w-7 place-items-center rounded-full bg-primary font-semibold text-primary-foreground" : other ? "text-muted-foreground" : "font-medium")}>{Number(d.date.slice(8))}</span>
            {(d.count > 0 || !d.closed) && <span className={cn("tabular text-xs leading-4 @t3/page:text-sm @t3/page:leading-5", d.count === 0 && "text-muted-foreground")}>{d.count}<span className="@max-t2/page:sr-only"> janji</span></span>}
            {d.closed && <span className="text-xs leading-4 text-muted-foreground [overflow-wrap:anywhere]"><span className="@max-t3/page:hidden">{d.reason ?? "Tutup"}</span><span className="@t3/page:hidden">Tutup</span></span>}
          </Link>
        );
      })}
    </div>
  );
}
export const monthTitle = (month: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
