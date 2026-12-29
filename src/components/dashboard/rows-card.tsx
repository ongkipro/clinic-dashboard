// The first rows of a list on a home: rows inside a card (CardRows), and the lists behind the figures of a home that would otherwise show
// figures only (HomeLists, ADAPTIVE.md section 13). Server-compatible, no data access: the page hands over the rows its reader gave.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { StaffPhoto } from "../photo";
import { whole } from "../templates/whole";
import { personTone } from "../ui/tile";
import { DashboardCell, DashboardGrid, fillRows, type Span } from "./page";
import { SectionCard } from "./section-card";

// A person's initials in a round 32 px mark, as in Volum's people lists. Decoration: the name stands beside it.
// `staffId`: of a staff member, whose photo stands over the initials.
export function Initials({ name, staffId }: { name: string; staffId?: string | null }) {
  const words = name.replace(/\(.*?\)/g, "").split(/\s+/).filter((w) => /^\p{L}/u.test(w) && !w.endsWith("."));
  return <span aria-hidden="true" className={cn("@max-[16em]:hidden person-mark relative size-8 text-xs", personTone(name))}>{words.slice(0, 2).map((w) => w[0].toUpperCase()).join("")}{staffId && <StaffPhoto staffId={staffId} />}</span>;
}

// href null: the page behind the row is not reachable, so it is plain text (no dead link). `person`: the title is a name and gets its initials.
export type CardRow = { key: string; href: string | null; title: string; subtitle: string; badge?: React.ReactNode; person?: boolean; staffId?: string | null; more?: { label: string; of: string; href: string }; prefetch?: false }; // `more`: a second way, `of` whom it is for a screen reader; `prefetch: false`: opening it is logged

function Item({ r }: { r: CardRow }) {
  const body = (
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere] group-hover/row:underline">{r.title}</span>
      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{whole(r.subtitle)}</span>
    </span>
  );
  return (
    <li className={cn("relative min-w-0 py-2.5 first:pt-0 last:pb-0", r.href && "group/row")}>
      {r.href ? (
        <Link href={r.href} prefetch={r.prefetch} className="flex min-h-[36px] min-w-0 items-center gap-3 text-foreground no-underline after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring max-md:min-h-[44px]">
          {r.person && <Initials name={r.title} staffId={r.staffId} />}{body}<ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      ) : <div className="flex min-h-[36px] min-w-0 items-center gap-3">{r.person && <Initials name={r.title} staffId={r.staffId} />}{body}</div>}
      {/* under the title, never beside it: at 200 % text a badge beside a narrow title crushes it to a letter per line */}
      {(r.badge || r.more) && (
        <div className={cn("mt-1 min-w-0", r.more && "flex flex-wrap items-center gap-x-3", r.person && "@min-[16em]:pl-11")}>
          {r.badge}
          {r.more && <Link href={r.more.href} prefetch={false} className="relative z-[1] inline-flex min-h-[var(--target)] items-center text-sm font-medium text-primary no-underline hover:underline">{r.more.label}<span className="sr-only">{` ${r.more.of}`}</span></Link>}
        </div>
      )}
    </li>
  );
}

// `limit`: the rows shown at once; the rest open in place (native details: keyboard, no JavaScript), so one long list never buries the next card.
export function CardRows({ label, rows, limit = rows.length }: { label: string; rows: readonly CardRow[]; limit?: number }) {
  const list = "m-0 grid min-w-0 list-none content-start divide-y divide-border p-0";
  const more = rows.slice(limit);
  return (
    <>
      <ul aria-label={label} className={list}>{rows.slice(0, limit).map((r) => <Item key={r.key} r={r} />)}</ul>
      {more.length > 0 && (
        <details className="group min-w-0">
          <summary className="inline-flex min-h-8 cursor-pointer items-center text-sm font-medium text-primary max-md:min-h-[44px]">
            <span className="group-open:hidden">{`Tampilkan ${more.length} lainnya`}</span><span className="hidden group-open:inline">Tampilkan lebih sedikit</span>
          </summary>
          <ul aria-label={`${label}, lanjutan`} className={list}>{more.map((r) => <Item key={r.key} r={r} />)}</ul>
        </details>
      )}
    </>
  );
}

const FIRST = 5; // rows a home shows of one list; the rest is one press away, on the list's own page
const n = new Intl.NumberFormat("id-ID");
// two beside each other on a tablet, three or four across on a desktop; a single list has the row
const SPANS: Record<1 | 2 | 3 | 4, Span> = { 1: { t3: 12 }, 2: { t2: 6, t3: 6 }, 3: { t2: 6, t3: 6, t4: 4 }, 4: { t2: 6, t3: 6, t5: 3 } };

/** total: how many the list has, when the rows are only the first of them. */
export type HomeList = { id: string; title: string; href: string; rows: readonly CardRow[]; total?: number };

/** The lists behind the figures of a home, under them. An empty list is the 0 in its figure and gets no card; without any row nothing is drawn. */
export function HomeLists({ lists }: { lists: readonly (HomeList | false | null | undefined)[] }) {
  const some = lists.filter((l): l is HomeList => Boolean(l) && (l as HomeList).rows.length > 0);
  if (some.length === 0) return null;
  // five: three across, then two (never a last one alone over the row on a wide page)
  const span = (i: number): Span => (some.length === 5 ? { t2: 6, t3: 6, t5: i < 3 ? 4 : 6 } : SPANS[Math.min(some.length, 4) as 1 | 2 | 3 | 4]);
  return (
    <DashboardGrid>
      {fillRows(some.map((l, i) => ({ ...l, span: span(i) }))).map((l) => (
        <DashboardCell key={l.id} span={l.span}>
          <SectionCard id={l.id} title={`${l.title} (${n.format(l.total ?? l.rows.length)})`} link={{ label: "Lihat semua", href: l.href }}>
            <CardRows label={l.title} rows={l.rows.slice(0, FIRST)} />
          </SectionCard>
        </DashboardCell>
      ))}
    </DashboardGrid>
  );
}
