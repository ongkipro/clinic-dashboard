// "Perlu ditangani" as one compact strip (UX-20 section 1; DESIGN: never colour alone). One short item per matter, side by side and
// wrapping. An item with a target is a bordered link with the small plate of the area it leads to and a chevron; one without is plain text, so the two never look alike. The caller
// orders them and drops measured zeros; a count nobody could read is not an empty queue, so it is said once, quietly, with its reason. Nothing to say: no strip.
// More than six: the first six stand in view and the rest opens in place, so the caller puts first what has a time limit or a person waiting.
// On a phone the items are one row that scrolls sideways (tab-row.tsx: the cut side fades), without the box, so the figures stay near the top.
import { ChevronRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { AREA_ICON } from "../art/icons";
import { ShowMore } from "./section-card";
import { areaAt, subjectOf } from "../shell/nav";
import { Tile } from "../ui/tile";
import { TabRow } from "../ui/tab-row";

// "3" "persetujuan menunggu"; detail: "Sisa Rp600.000"; area: the address whose area it is about, when the link opens a report of another area
type Known = { key: string; count: string; label: string; detail?: string; href?: string; area?: string };
type Unreadable = { key: string; label: string; unavailable: string; href?: string }; // the reason; the page where it can be read or tried again
export type AttentionItem = Known | Unreadable;
const unreadable = (i: AttentionItem): i is Unreadable => "unavailable" in i;

function Item({ i }: { i: Known }) {
  const text = <span className="min-w-0 [overflow-wrap:anywhere]"><strong className="tabular font-semibold">{i.count}</strong> {i.label}{i.detail && <span className="text-muted-foreground"> · {i.detail}</span>}</span>;
  return i.href ? (
    <Link href={i.href} className="press inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-lg border border-border bg-background py-1 pl-1.5 pr-2 text-sm text-foreground no-underline shadow-xs hover:bg-accent active:bg-pressed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-md:min-h-[44px]">
      <Tile size="sm" icon={AREA_ICON[areaAt(i.area ?? i.href) as keyof typeof AREA_ICON]} subject={subjectOf(i.area ?? i.href)} />{text}<ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  ) : <span className="inline-block px-1 py-1 text-sm text-foreground">{text}</span>;
}

const FIRST = 6;
export function AttentionStrip({ items, title = "Perlu ditangani", id = "perlu" }: { items: readonly AttentionItem[]; title?: string; id?: string }) {
  if (items.length === 0) return null;
  const known = items.filter((i): i is Known => !unreadable(i));
  const missing = items.filter(unreadable);
  const cut = known.length > FIRST + 1 ? FIRST : known.length; // one alone behind a button would save nothing
  const list = (some: readonly Known[], label: string) => (
    <ul aria-label={label} className="m-0 flex min-w-0 list-none flex-wrap items-center gap-x-2 gap-y-1.5 p-0 max-[699px]:flex-nowrap">
      {some.map((i) => <li key={i.key} data-attention={i.key} data-plain={i.href ? undefined : ""} className="min-w-0 max-[699px]:shrink-0 max-[699px]:max-w-[calc(100vw-80px)]"><Item i={i} /></li>)}
    </ul>
  );
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-group)] border border-border bg-card px-4 py-3 max-[699px]:gap-x-1 max-[699px]:border-0 max-[699px]:p-0">
      <h2 id={id} className={`m-0 flex items-center gap-2 text-sm font-semibold text-foreground ${known.length > 0 ? "basis-full @min-[56em]:basis-auto max-[699px]:basis-auto" : "basis-full"}`}>
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" /><span className={known.length > 0 ? "max-[699px]:sr-only" : undefined}>{title}</span>
      </h2>
      {/* the padding keeps a focus ring whole inside the scrolling row */}
      {known.length > 0 && (
        <TabRow as="div" current={known.map((i) => i.key).join("|")} className="flex min-w-0 flex-[1_1_18em] max-[699px]:flex-[1_1_0%] max-[699px]:p-1">
          {list(known.slice(0, cut), title)}
        </TabRow>
      )}
      {cut < known.length && <div className="min-w-0 basis-full"><ShowMore n={known.length - cut}><div className="min-w-0 pt-1.5 max-[699px]:overflow-x-auto max-[699px]:p-1">{list(known.slice(cut), `${title}, lainnya`)}</div></ShowMore></div>}
      {missing.length > 0 && (
        <p data-attention="unavailable" className="m-0 min-w-0 max-w-[65ch] basis-full text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          {missing.map((i, n) => (
            <Fragment key={i.key}>{n > 0 && " "}{`${i.label}: Belum tersedia (${i.unavailable}).`}{i.href && <>{" "}<Link href={i.href} className="inline-flex min-h-[var(--target)] items-center font-medium text-foreground underline underline-offset-2">Buka {i.label}</Link></>}</Fragment>
          ))}
        </p>
      )}
    </section>
  );
}
