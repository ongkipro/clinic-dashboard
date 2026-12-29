// Papan (FF-1): the day as columns under one clock. White is planned time, grey is closed, a break or somebody who is not there. A white place is a
// link that opens Janji Baru with that person, date and hour; an appointment is a link to its page. Nothing is dragged. The box scrolls inside itself
// (board-scroll.tsx starts it at the present hour), so the names and the hours stay in view. Below tablet width the page shows the day list instead.
import { cn } from "cn";
import { CalendarOff, CircleCheck, CircleX, Clock, type LucideIcon, Circle, Plus } from "lucide-react";
import Link from "next/link";
import type { StatusTone } from "../../../components/ui/status-badge";
import type { CalendarRow } from "../../../modules/scheduling/appointments/appointments";
import { clock, type Column, COLUMNS, type ColumnKind, type DayBoard, type Span } from "./board";
import { BoardScroll } from "./board-scroll";
import { overdue, STATE, ZONE } from "./labels";

const dot = (hhmm: string) => hhmm.replace(":", ".");
const TINT: Partial<Record<StatusTone, string>> = {
  success: "border-success/30 bg-success-soft",
  warning: "border-warning/40 bg-warning-soft",
  danger: "border-destructive/30 bg-danger-soft",
};
const ICON: Partial<Record<StatusTone, LucideIcon>> = { success: CircleCheck, warning: Clock, danger: CircleX };
export const stateOf = (a: CalendarRow, now: number) => (overdue(a, now) ? { label: "Lewat jamnya", tone: "warning" as const } : STATE[a.state] ?? { label: a.state, tone: "neutral" as const });

const at = (b: DayBoard, s: Span): React.CSSProperties => ({ top: `calc(var(--h) * ${(s.from - b.from) / 60})`, height: `calc(var(--h) * ${(s.until - s.from) / 60})` });

function Card({ b, c, a, span, kind, nowMs }: { b: DayBoard; c: Column; a: CalendarRow; span: Span; kind: ColumnKind; nowMs: number }) {
  const st = stateOf(a, nowMs);
  const Icon = ICON[st.tone] ?? Circle;
  const long = span.until - span.from;
  const who = kind === "petugas" ? [...a.rooms, ...a.devices].map((x) => x.name).join(", ") : a.performerName;
  const hours = `${dot(clock(span.from))}–${dot(clock(span.until))}`;
  return (
    <li className="absolute inset-x-1 min-h-8 pointer-coarse:min-h-11" style={at(b, span)}>
      <Link href={`/jadwal/${a.id}`} prefetch={false} title={`${hours} ${a.patientName}, ${a.serviceName}, ${st.label}`}
        className={cn("group/card flex h-full min-w-0 gap-1.5 overflow-hidden rounded-md border px-2 text-foreground no-underline focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring", long >= 45 ? "items-start py-1" : "items-center", TINT[st.tone] ?? "border-border bg-neutral-soft")}>
        <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", long >= 45 && "mt-0.5", { success: "text-success", warning: "text-warning", danger: "text-destructive" }[st.tone as string] ?? "text-muted-foreground")} />
        <span className="grid min-w-0 flex-1 content-start">
          <span className={cn("tabular text-xs leading-4 text-muted-foreground", long < 45 && "sr-only")}>{hours}</span>
          <span className="truncate text-sm leading-5 font-medium underline-offset-2 group-hover/card:underline group-focus-visible/card:underline">{a.patientName}</span>
          {long >= 55 && <span className="truncate text-xs leading-4">{a.serviceName}</span>}
          {long >= 75 && who && <span className="truncate text-xs leading-4 text-muted-foreground">{who}</span>}
          <span className="sr-only">{`, ${long < 55 ? `${a.serviceName}, ` : ""}${st.label}${a.unstaffed ? ", petugas perlu diganti" : ""}, ${c.name}`}</span>
        </span>
      </Link>
    </li>
  );
}

function Lane({ b, c, kind, nowMs, book }: { b: DayBoard; c: Column; kind: ColumnKind; nowMs: number; book?: (c: Column, start: string) => string }) {
  return (
    <section aria-labelledby={`kolom-${c.id}`} className="relative min-w-0 border-l border-border bg-muted/70" style={{ height: `calc(var(--h) * ${(b.until - b.from) / 60})` }}>
      {c.open.map((s) => <span key={s.from} aria-hidden="true" className="absolute inset-x-0 bg-card" style={at(b, s)} />)}
      {b.now !== null && <span aria-hidden="true" className="absolute inset-x-0 top-0 bg-muted/70" style={{ height: `calc(var(--h) * ${(b.now - b.from) / 60})` }} />}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(to_bottom,var(--border)_0_1px,transparent_1px_var(--h))]" />
      {c.notes.map((s) => <p key={`${s.from}${s.text}`} className="absolute inset-x-0 m-0 grid place-items-center overflow-hidden bg-muted px-1 text-center text-xs leading-4 text-muted-foreground" style={at(b, s)}><span>{s.text}<span className="sr-only">{` ${dot(clock(s.from))} sampai ${dot(clock(s.until))}`}</span></span></p>)}
      {/* under the cards: a line through a name reads as cancelled */}
      {b.now !== null && <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t-2 border-destructive" style={{ top: `calc(var(--h) * ${(b.now - b.from) / 60})` }} />}
      <ul aria-label={`Janji ${c.name}`} className="m-0 list-none p-0 empty:hidden">
        {c.cards.map((x) => <Card key={x.a.id} b={b} c={c} a={x.a} span={x} kind={kind} nowMs={nowMs} />)}
      </ul>
      {book && c.free.length > 0 && (
        <ul aria-label={`Waktu kosong ${c.name}`} className="m-0 list-none p-0">
          {/* a whole hour stands at the axis already: with a mouse it shows on the place under the pointer, on a touch screen always, since nothing else says that it can be pressed */}
          {c.free.map((s) => (
            <li key={s.from} className="absolute inset-x-0" style={at(b, s)}>
              <Link href={book(c, s.start)} prefetch={false} className="group/free flex h-full min-w-0 items-start gap-1 border border-transparent px-2 pt-0.5 text-muted-foreground no-underline hover:border-primary/40 hover:bg-tint-select hover:text-foreground focus-visible:z-10 focus-visible:bg-tint-select focus-visible:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-pressed">
                <span className="sr-only">{`Buat janji ${c.name} jam `}</span><span className={cn("tabular text-xs leading-4", s.start.endsWith(":00") && "pointer-fine:opacity-0 group-hover/free:opacity-100 group-focus-visible/free:opacity-100")}>{dot(s.start)}</span>
                <Plus aria-hidden="true" className="mt-px ml-auto size-3.5 opacity-0 group-hover/free:opacity-100 group-focus-visible/free:opacity-100" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** `out`: where a column is recorded as not usable, or its affected appointments are worked off; without it (a role that does not book) no such button.
 *  `book`: the address of Janji Baru for a free place; without it (a role that does not book) the free time is only white. */
export function Papan({ b, kind, tz, nowMs, label, book, out }: { b: DayBoard; kind: ColumnKind; tz: string; nowMs: number; label: string; book?: (c: Column, start: string) => string; out?: (c: Column) => string }) {
  const hours = Array.from({ length: (b.until - b.from) / 60 }, (_, i) => b.from + i * 60);
  const quiet = [b.away.length > 0 && `Tidak hadir: ${b.away.join(", ")}.`, b.off.length > 0 && `Tidak dijadwalkan: ${b.off.join(", ")}.`].filter(Boolean).join(" ");
  return (
    <div className="grid min-w-0 gap-2">
      <BoardScroll key={label} label={label} at={b.now === null ? null : (b.now - b.from) / 60}>
        <div className="grid [--h:4rem] pointer-coarse:[--h:5.5rem]" style={{ minWidth: `${3.5 + b.columns.length * 8}rem`, gridTemplateColumns: `3.5rem repeat(${b.columns.length}, minmax(8rem, 1fr))` }}>
          <div className="sticky top-0 left-0 z-30 border-b border-border bg-card px-2 py-2 text-xs text-muted-foreground">{ZONE[tz] ?? ""}</div>
          {b.columns.map((c) => (
            <div key={c.id} className="sticky top-0 z-20 flex min-w-0 items-start gap-1 border-b border-l border-border bg-card py-1.5 pr-1 pl-2">
              <div className="grid min-w-0 flex-1 content-start"><h2 id={`kolom-${c.id}`} className="m-0 truncate text-sm leading-5 font-medium" title={c.name}>{c.name}</h2>
              <p className={cn("m-0 truncate text-xs leading-4", c.alert ? "font-medium text-warning" : "text-muted-foreground")}>{c.note}</p></div>
              {out && <Link href={out(c)} prefetch={false} title={c.alert || c.out ? `Urus janji ${c.name}` : `Catat ${c.name} berhalangan`} aria-label={c.alert || c.out ? `Urus janji ${c.name}` : `Catat ${c.name} berhalangan`} className={cn("inline-grid size-8 shrink-0 place-items-center rounded-md hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11", c.alert ? "text-warning" : "text-muted-foreground")}><CalendarOff aria-hidden="true" className="size-4" /></Link>}
            </div>
          ))}
          <div aria-hidden="true" className="sticky left-0 z-10 bg-card">
            {hours.map((m) => <div key={m} className="tabular h-(--h) border-t border-border px-2 text-xs leading-5 text-muted-foreground first:border-t-0">{dot(clock(m))}</div>)}
            {b.now !== null && <span className="absolute right-0 size-2 translate-x-1/2 -translate-y-1/2 rounded-full bg-destructive" style={{ top: `calc(var(--h) * ${(b.now - b.from) / 60})` }} />}
          </div>
          {b.columns.map((c) => <Lane key={c.id} b={b} c={c} kind={kind} nowMs={nowMs} book={book} />)}
        </div>
      </BoardScroll>
      {quiet && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{quiet}</p>}
    </div>
  );
}
export const kindOf = (x: string | undefined): ColumnKind => (x && Object.hasOwn(COLUMNS, x) ? (x as ColumnKind) : "petugas");
