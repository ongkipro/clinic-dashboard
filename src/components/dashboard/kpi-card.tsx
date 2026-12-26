// KPI row and card: label with its icon plate at the right, an optional muted line, the value, comparison, note, and where the page has one
// the figure's small trend; the row stretches them to one height. A card with a target is a link as a whole (one named link laid over it, so
// the target is the card itself) and has a chevron after its label; one without is not hoverable and has none. The four figures that have a
// subject (kpi-icons.ts) wear its colour in the plate, the trend and the foot of the card; the text stays ink. How a card answers to pointer
// and press: styles/figures.css. The only other control inside a card is the plate, where the page sent the parts of the figure (`detail`).
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { SUBJECT_CLASS, type Subject } from "../../styles/subject";
import { Tile, type TileIcon } from "../ui/tile";
import { FigureDetail } from "./figure-detail";
import { FIGURE_SUBJECT, KPI_ICON } from "./kpi-icons";

// Phones: two across (one below 20em, i.e. enlarged text), without the plate: beside it "pembayaran" broke in two.
const COLS = {
  2: "", 3: "@min-[40em]:grid-cols-3", 4: "@min-[52em]:grid-cols-4",
  // three, five or six across where a card is narrow (200 % text; a laptop): the plate leaves, so a word such as "pembayaran" never breaks
  5: "@min-[40em]:grid-cols-3 @min-[60em]:grid-cols-5 @min-[60em]:@max-[76em]:[&_section>div>.tile]:hidden",
  6: "@min-[32em]:grid-cols-3 @min-[32em]:@max-[40em]:[&_section>div>.tile]:hidden @min-[68em]:grid-cols-6 @min-[68em]:@max-[82em]:[&_section>div>.tile]:hidden",
  // eleven cards, the last over two columns: three rows on a desktop instead of four
  11: "@min-[40em]:grid-cols-3 @min-[68em]:grid-cols-4",
} as const;
// The cards of one row share three rows (subgrid: label, value, the rest), so a label that wraps never puts one value lower than its
// neighbours. A card may sit in a plain <div> that only sets its span.
const ALIGN = "[&>section]:row-span-3 [&>section]:grid-rows-subgrid [&>div:has(>section)]:row-span-3 [&>div:has(>section)]:grid [&>div:has(>section)]:grid-rows-subgrid [&>div>section]:row-span-3 [&>div>section]:grid-rows-subgrid";
// The figures of one group have one size, that of the longest of them (data-long, below), so a sum never stands smaller than the Rp0 beside it.
const ONE_SIZE = [
  'has-data-[long="1"]:not-has-data-[long="2"]:not-has-data-[long="3"]:[&_.figure-value]:text-[clamp(1.125rem,15cqi,1.5rem)]',
  'has-data-[long="2"]:not-has-data-[long="3"]:[&_.figure-value]:text-[clamp(1rem,11cqi,1.5rem)]',
  'has-data-[long="3"]:[&_.figure-value]:text-[clamp(0.8125rem,9.5cqi,1.5rem)]',
];
export function KpiGrid({ label, cols, children }: { label: string; cols: keyof typeof COLS; children: React.ReactNode }) {
  return (
    <div role="group" data-slot="kpi-grid" aria-label={label} className={cn(ALIGN, ONE_SIZE, "grid min-w-0 grid-cols-[minmax(0,1fr)] items-stretch gap-3 [--kpi-pad:1rem] @min-[20em]:grid-cols-2 @min-[20em]:@max-[28em]:[&_section>div>.tile]:hidden @min-[40em]:gap-4", cols < 5 || cols === 11 ? "@min-[40em]:[--kpi-pad:1.5rem]" : "[--kpi-tile:1.75rem]", COLS[cols])}>
      {children}
    </div>
  );
}

// Every value is 24 px (DESIGN); only one too long for half a phone shrinks with its card, by the LENGTH of its longest word, so a count never
// shrinks because its card is narrow. A value without a space (money) stays on one line; one of several words wraps between them.
const SIZE = ["text-2xl", "text-[clamp(1.125rem,15cqi,1.5rem)]", "text-[clamp(1rem,11cqi,1.5rem)]", "text-[clamp(0.8125rem,9.5cqi,1.5rem)]"] as const; // the last: Rp1.234.567.890 and longer
function lengthOf(v: string): 0 | 1 | 2 | 3 {
  const n = Math.max(...v.split(" ").map((w) => w.length));
  return n <= (v.includes("Rp") ? 8 : 9) ? 0 : n <= 12 ? 1 : n <= 14 ? 2 : 3;
}

// "tanpa": there is no honest comparison (previous period Rp0 or unknown): neutral words, no arrow, no percentage.
export type KpiDelta = { direction: "naik" | "turun" | "tetap" | "tanpa"; text: string };
const MARK = { naik: "▲ ", turun: "▼ ", tetap: "■ ", tanpa: "" } as const;

export function KpiCard({ id, label, basis, value, unavailable, delta, note, href, trend, detail, icon, subject: own }: {
  id: string;
  label: string; // plain words, no "(K1)"
  basis?: string; // one muted line under the label: what is counted, or for which period. Give it to every card of a row or to none
  value?: string; // formatted by the page
  unavailable?: string; // the reason; replaces the value, never 0
  delta?: KpiDelta;
  note?: string; // the one supporting fact, under the value
  href?: string;
  trend?: React.ReactNode; // <FigureTrend> or <FigureShares>, at the foot of the card; not on a phone
  detail?: React.ReactNode; // "Rincian cepat": the parts of the figure (DetailPart), only what the page has read anyway
  icon?: TileIcon; // a figure of the vendor console, which kpi-icons.ts (clinic figures) does not know, and its subject
  subject?: Subject;
}) {
  const off = value === undefined;
  const Icon = icon ?? KPI_ICON[id];
  const subject = own ?? FIGURE_SUBJECT[id];
  return (
    <section aria-labelledby={`kpi-${id}`} data-metric={id} data-state={off ? "unavailable" : "value"}
      className={cn("figure relative grid h-full min-w-0 content-start gap-0 rounded-[var(--radius-group)] border px-[var(--kpi-pad,1rem)]", subject ? SUBJECT_CLASS[subject] : "f0", href && "figure-link tile-host")}>
      <div className="flex min-w-0 items-start justify-between gap-1 pb-2 low:pb-1">
        <div className="grid min-w-0 gap-0.5">
          {/* the chevron has no width of its own and stands in the label's end padding, so it never wraps to a line alone */}
          <h2 id={`kpi-${id}`} className="m-0 min-w-0 text-sm font-medium leading-5 text-foreground [overflow-wrap:anywhere]">
            {href ? <><span className="pr-4">{label}</span><ChevronRight aria-hidden="true" className="figure-go -ml-3.5 inline size-3.5 align-[-0.15em] text-muted-foreground" /></> : label}
          </h2>
          {basis && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{basis}</p>}
        </div>
        {detail && !off
          ? <FigureDetail id={id} subject={subject} label={label} basis={basis} value={value} href={href}>{detail}</FigureDetail>
          : Icon && <Tile icon={Icon} subject={subject} />}
      </div>
      {/* the container the value's size is measured against; not the card itself, whose containment would end the shared rows */}
      <div className="@container min-w-0">{off
        ? <p data-kpi="unavailable" className="m-0 text-sm font-semibold leading-8 text-muted-foreground">Belum tersedia</p>
        : <p data-kpi="value" className={cn("figure-value tabular m-0", SIZE[lengthOf(value)], value.includes(" ") ? "[overflow-wrap:anywhere]" : "whitespace-nowrap", "font-bold leading-8 tracking-tight text-foreground")} data-long={lengthOf(value) || undefined}>{value}</p>}</div>
      <div className="mt-1 flex min-w-0 flex-col gap-1 empty:hidden">
        {delta && !off && (
          <p data-delta={delta.direction} className={cn("m-0 text-xs font-medium leading-relaxed", delta.direction === "naik" ? "text-success" : delta.direction === "turun" ? "text-destructive" : "text-muted-foreground")}>
            <span aria-hidden="true">{MARK[delta.direction]}</span>{delta.text}
          </p>
        )}
        {(off ? unavailable : note) && <p className="m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{off ? unavailable : note}</p>}
        {!off && trend}
      </div>
      {href && <Link href={href} aria-label={`${label}, lihat rincian`} className="absolute inset-0 rounded-[var(--radius-group)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />}
    </section>
  );
}
