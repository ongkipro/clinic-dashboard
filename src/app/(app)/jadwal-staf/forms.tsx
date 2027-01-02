"use client";
// Jadwal Staf forms (UX-33, PR-48, T-043). The week grid is one form (Simpan Jadwal) with one set of
// inputs: a staff × day grid at regular widths, one day at a time at compact widths, switched by CSS only.
// After a refused save the grid remounts from the values the action returns (the T-035 lesson); after a
// save the page reloads from the database.
import { cn } from "cn";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useActionState, useLayoutEffect, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { PersonCell } from "../../../components/templates/person";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "../../../components/ui/alert-dialog";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Interval } from "../../../modules/org/branches/branches";
import type { Leave, LeaveRequest, ShiftRow } from "../../../modules/scheduling/rosters/rosters";
import { addLeaveAction, cancelLeaveAction, decideRequestAction, type JadwalState, returnLeaveAction, saveWeekAction } from "./actions";
import { FREE, kindText, ShiftChips } from "./chips";
import { Conflicts } from "./conflicts";
import { CopyWeek } from "./copy-button";
import { type Cover, coverOf, thin } from "./cover";
import { pickDay, useShownDay } from "./picked-day";
import { RepeatSheet } from "./repeat-sheet";
import { dayLabel, firstRole, LEAVE_LABEL, ROLE_LABEL, rosterRows, SUDDEN, weekLabel } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDateRangePicker } from "../../../components/ui/form-date-range";
import { FormTimePicker } from "../../../components/ui/form-time";
import { FormNotice } from "../../../components/ui/form-notice";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { ABOVE_SAVE_BAR, SaveBar } from "../../../components/ui/save-bar";
import { SearchInput } from "../../../components/ui/search-input";
import { useUnsavedWhile } from "../../../components/ui/unsaved";
import { affectedHref } from "../jadwal/janji-text";
import { ConfirmSubmit } from "../kasir/confirm";
import { addDays, boxText, cellError, type CellValues, copyMessage, copyWeek, shiftChips } from "./week-copy";

const input = `${FIELD_INPUT} px-2`;
const hintCls = "text-xs text-muted-foreground";

type Staff = { id: string; name: string; roles: string[]; until?: string | null };
type Shut = { date: string; from: string | null; until: string | null };

function cellFrom(shifts: ShiftRow[], staffId: string, date: string): CellValues {
  const w = shifts.find((s) => s.staffId === staffId && s.date === date && s.kind === "work");
  const b = shifts.find((s) => s.staffId === staffId && s.date === date && s.kind === "break");
  return { starts: w?.starts ?? "", ends: w?.ends ?? "", bstart: b?.starts ?? "", bend: b?.ends ?? "" };
}

const NONE = FREE;
const same = (a: CellValues, b: CellValues) => a.starts === b.starts && a.ends === b.ends && a.bstart === b.bstart && a.bend === b.bend;
const dot = (t: string) => t.replace(":", ".") || "?"; // "?": one of a pair is still missing
const work = (v: CellValues) => (v.starts || v.ends ? `${dot(v.starts)}–${dot(v.ends)}` : "");
const rest = (v: CellValues) => (v.bstart || v.bend ? `${dot(v.bstart)}–${dot(v.bend)}` : "");

// One staff × day cell: the hours as text; pressing it opens the four times beside it. The times post from hidden inputs that are always in
// the form, so a closed cell and a day that is not shown on the phone are saved too. Past days are text only (not posted).
// `brush`: a shift chip is pressed, so a press on the box takes those hours instead of opening it.
function Cell({ staff, date, v, was, changed, past, onLeave, brush, onChange }: {
  staff: Staff; date: string; v: CellValues; was: CellValues; changed: boolean; past: boolean; onLeave: boolean; brush: CellValues | null; onChange: (v: CellValues) => void;
}) {
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const wrong = changed ? cellError(v) : null;
  const who = `${staff.name}, ${dayLabel(date)}`;
  if (past) {
    // in the week grid the staff column is hidden from assistive technology, so the text names whose day it is
    return <span className={`${hintCls} grid min-h-[44px] content-center py-1 [overflow-wrap:anywhere]`}><span><span className="hidden @[52rem]:sr-only @[52rem]:inline">{`${staff.name}: `}</span>{work(v) ? `${work(v)}${rest(v) ? ` (istirahat ${rest(v)})` : ""}` : <><span className="@[52rem]:sr-only">Tidak bekerja</span><span aria-hidden="true" className="hidden @[52rem]:inline">–</span></>}</span></span>;
  }
  const pick = (k: keyof CellValues, label: string, midnight = false) => (
    <div className="grid min-w-0 gap-1">
      <span aria-hidden="true" className={hintCls}>{label.split(" ")[0]}</span>
      <FormTimePicker compact allowMidnightEnd={midnight} aria-label={`${label} ${who}`} value={v[k]} onValueChange={(x) => { setRefused(null); onChange({ ...v, [k]: x }); }} placeholder="Jam" />
    </div>
  );
  // Only hours that can be saved close the box. A time that could not be read stays marked in its own field and never reached `v`.
  const take = () => {
    const bad = box.current?.querySelector<HTMLElement>('input[aria-invalid="true"]');
    const why = bad ? "Ada jam yang tidak terbaca. Contoh: 09.00." : cellError(v);
    setRefused(why);
    if (why) bad?.focus();
    else setOpen(false);
  };
  return (
    <div className="grid min-w-0 content-start gap-1">
      {(Object.keys(NONE) as (keyof CellValues)[]).map((k) => <input key={k} type="hidden" name={`s_${staff.id}_${date}_${k}`} value={v[k]} />)}
      <input type="hidden" name={`s_${staff.id}_${date}_was`} value={boxText(was)} />
      <Popover open={open} onOpenChange={(o) => { setRefused(null); if (o && brush) onChange(brush); else setOpen(o); }}>
        <PopoverTrigger asChild>
          <button type="button" {...(brush ? { "aria-haspopup": undefined, "aria-expanded": undefined, "aria-controls": undefined } : { "aria-haspopup": "dialog" as const })} aria-label={`Jam kerja ${who}: ${work(v) || "belum dijadwalkan"}${wrong ? `, ${wrong}` : ""}${rest(v) ? `, istirahat ${rest(v)}` : ""}${onLeave ? ", tidak hadir" : ""}${changed ? ", belum disimpan" : ""}`}
            className={cn("grid min-h-[44px] w-full min-w-0 content-center justify-items-start rounded-lg border px-2 py-1 text-left text-[0.8125rem] leading-[1.125rem] shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring @[52rem]:justify-items-center @[52rem]:px-1 @[52rem]:text-center",
              wrong ? "border-destructive bg-background hover:bg-accent active:bg-pressed" : changed ? "border-primary bg-tint-select hover:bg-tint-select-hover active:bg-tint-select-active" : work(v) ? "border-border bg-background hover:bg-accent active:bg-pressed" : "border-dashed border-border bg-transparent shadow-none hover:bg-accent active:bg-pressed @[52rem]:border-transparent @[52rem]:hover:border-border")}>
            <span className={cn("min-w-0 [overflow-wrap:anywhere]", work(v) ? "font-medium tabular-nums whitespace-nowrap" : "text-xs text-muted-foreground")}>{work(v) || <><span className="@[52rem]:hidden">Belum dijadwalkan</span><Plus aria-hidden="true" className="hidden size-3.5 @[52rem]:block" /></>}</span>
            {rest(v) && <span className="text-xs text-muted-foreground tabular-nums"><span className="@[52rem]:sr-only">Istirahat </span>{rest(v)}</span>}
            {onLeave && <span className="text-xs font-semibold text-[var(--warning)]">Tidak hadir</span>}
            {wrong && <span className="text-xs font-semibold text-[var(--danger)] [overflow-wrap:anywhere]">Periksa jam</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent ref={box} onInput={() => setRefused(null)} collisionPadding={8} aria-label={`Ubah jam ${who}`} className="max-h-(--radix-popover-content-available-height) w-[min(18rem,calc(100vw-2rem))] gap-3 overflow-y-auto p-4">
          <p className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{who}</p>
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">Jam kerja</span>
            <div className="grid grid-cols-2 gap-2">{pick("starts", "Mulai kerja")}{pick("ends", "Selesai kerja", true)}</div>
          </div>
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">Istirahat (opsional)</span>
            <div className="grid grid-cols-2 gap-2">{pick("bstart", "Mulai istirahat")}{pick("bend", "Selesai istirahat")}</div>
          </div>
          {refused && <p role="alert" className="m-0 text-sm text-[var(--danger)]">{refused}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {!same(v, NONE) && <Button type="button" size="sm" variant="ghost" onClick={() => { setOpen(false); onChange(NONE); }}>Kosongkan</Button>}
            <Button type="button" size="sm" onClick={take}>Pakai Jam Ini</Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

// One set of inputs for every width (inputs hidden by CSS still post, so two layouts would post every name twice: browser run 3).
// Compact: one day at a time, chosen with the day buttons. Regular: the day sections become display:contents and their cells are placed
// into a staff × day grid by row and column; seven days fit without sideways scroll.
type Grid = {
  week: string; days: string[]; today: string; staff: Staff[]; all: Staff[]; shifts: ShiftRow[]; previous: ShiftRow[]; closures: Shut[]; leave: Leave[]; hours: Interval[];
  before: { leave: { staffId: string; from: string; to: string }[]; closures: Shut[]; planned: string[] }; title: React.ReactNode; print: React.ReactNode;
  scope: string; // the branch and week a picked day belongs to (picked-day.tsx)
};

// all: everybody in the branch's roster, also while one role is shown (the count under the grid is of the branch); before: who was away and when it was closed the week before.
export function WeekForm(p: Grid & { ctx: RenderedContext; branch: string; start: string }) {
  const [state, act, pending] = useActionState<JadwalState, FormData>(saveWeekAction, {});
  const day = useShownDay(p.scope, p.start);
  const [repeat, setRepeat] = useState(false);
  const ids = p.staff.map((s) => s.id);
  // What is repeated is a saved week: the one shown, or the one before it when this one is still empty (the way in from "terisi sampai").
  const source = p.shifts.some((r) => ids.includes(r.staffId)) ? p.week : p.previous.some((r) => ids.includes(r.staffId)) ? addDays(p.week, -7) : null;
  return (
    <>
      <form action={act} aria-label="Jadwal minggu ini" className={cn("@container grid min-w-0 gap-3", ABOVE_SAVE_BAR)} key={state.n ?? 0}>
        <ContextFields ctx={p.ctx} />
        <input type="hidden" name="branch" value={p.branch} />
        <input type="hidden" name="week" value={p.week} />
        {p.staff.map((s) => <input key={s.id} type="hidden" name="staff" value={s.id} />)}
        <Week {...p} state={state} pending={pending} day={day} repeat={source ? () => setRepeat(true) : undefined} />
      </form>
      {source && p.days[6] >= p.today && <RepeatSheet ctx={p.ctx} branch={p.branch} week={source} before={source === p.week ? p.previous.some((r) => ids.includes(r.staffId)) : p.before.planned.some((id) => ids.includes(id))} staff={ids} open={repeat} onOpenChange={setRepeat} />}
    </>
  );
}

const roleOf = (s: Staff) => s.roles.map((r) => ROLE_LABEL[r]).join(", ");
// The role in the name's own bracket ("Tiara (Beauty Consultant)"), which the line under it already says.
const bracket = (s: Staff) => [...s.roles.map((r) => ROLE_LABEL[r]), "Beauty Consultant"].find((r) => s.name.toLowerCase().includes(`(${r.toLowerCase()}`));
const at = (r: number, c: number) => ({ "--r": r, "--c": c }) as React.CSSProperties;
const place = "@[52rem]:[grid-row:var(--r)] @[52rem]:[grid-column:var(--c)]";
const COLUMNS = "@[52rem]:grid-cols-[minmax(9.5rem,1.9fr)_repeat(7,minmax(5.6rem,1fr))]";
// The hours and the days stay in reach while a long list scrolls, where they leave room for it: not in a low window and not with large text (the widths are
// in rem, so they grow with the text).
const STAYS = "[@media(min-height:40rem)]:max-[699px]:@min-[20rem]:sticky [@media(min-height:40rem)]:min-[700px]:@min-[38rem]:sticky top-[calc(56px+var(--notice,0px))] z-[5] bg-background";
// JDW-09. A branch of a few people reads its grid at a glance, so the count, the search and the numbers beside the roles start above that.
const SMALL = 8;
// Salin and Ulangi are for everybody in the grid, so never while a search hides one of them.
const SEARCHING = "Hapus pencarian nama dulu. Salin dan Ulangi berlaku untuk semua staf di jadwal ini, bukan hanya nama yang dicari.";
const PERFORM = ["doctor", "nurse", "therapist"];
const COVER_HEAD = "Paling sedikit bertugas (siang · malam)";
const half = (n: number | null) => (n === null ? "tutup" : String(n));
type Count = { now: Cover | null; before: Cover | null };
const low = ({ now, before }: Count) => [thin(now?.early ?? null, before?.early), thin(now?.late ?? null, before?.late)];
const Halves = ({ c, warn = [] }: { c: Cover; warn?: boolean[] }) => <><span className="sr-only">siang </span><span className={cn(warn[0] && "text-warning")}>{half(c.early)}</span><span aria-hidden="true"> · </span><span className="sr-only">, malam </span><span className={cn(warn[1] && "text-warning")}>{half(c.late)}</span></>;
// Under half of last week: its two numbers stand under those of this week. In the grid the words "minggu lalu" stand once, at the head of the row.
function CoverCell({ label, count, className, style }: { label: string; count: Count; className: string; style: React.CSSProperties }) {
  const weak = low(count);
  return (
    <p data-slot="cover" data-low={weak.includes(true) ? "" : undefined} className={cn("m-0 grid min-h-9 min-w-0 content-center border-t border-border px-2 py-1.5 text-sm tabular-nums @max-[52rem]:grid-cols-2 @[52rem]:justify-items-center @[52rem]:px-1 @[52rem]:text-center", className)} style={style}>
      <span className="@[52rem]:sr-only">{`${label}: `}</span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 @[52rem]:grid @[52rem]:justify-items-center">
        {count.now ? <span className="font-medium whitespace-nowrap"><Halves c={count.now} warn={weak} /></span> : <span className="text-xs text-muted-foreground">Tutup</span>}
        {weak.includes(true) && <span className="text-xs text-warning whitespace-nowrap"><span className="sr-only">{`. Kurang ${["siang", "malam"].filter((_, i) => weak[i]).join(" dan ")}, `}</span><span className="@[52rem]:sr-only">minggu lalu </span><Halves c={count.before!} /></span>}
      </span>
    </p>
  );
}
// The edited hours live here, so a new answer (the form's key) starts from the posted values after a refusal, else from the database.
function Week({ scope, week, days, today, staff, all, shifts, previous, closures, leave, hours, before, title, print, state, pending, day, repeat }: Grid & {
  state: JadwalState; pending: boolean; day: string; repeat?: () => void;
}) {
  const posted = state.error ? state.values ?? {} : null;
  const [edits, setEdits] = useState<Record<string, CellValues>>(() => {
    const start: Record<string, CellValues> = {};
    if (posted) for (const s of staff) for (const d of days) {
      const k = (x: string) => posted[`s_${s.id}_${d}_${x}`] ?? "";
      const v = { starts: k("starts"), ends: k("ends"), bstart: k("bstart"), bend: k("bend") };
      if (d >= today && boxText(v) !== k("was")) start[`${s.id}|${d}`] = v; // only what was typed: another box may have changed meanwhile
    }
    return start;
  });
  const off = (s: Staff, d: string) => Boolean(s.until && d > s.until) || leave.some((l) => !l.cancelledAt && l.staffId === s.id && l.from <= d && d <= l.to);
  const changed = (s: Staff, d: string) => { const e = edits[`${s.id}|${d}`]; return e !== undefined && !same(e, cellFrom(shifts, s.id, d)); };
  const dirty = staff.reduce((n, s) => n + days.filter((d) => changed(s, d)).length, 0);
  // Another week, branch or role puts another grid here, and a reload drops this one: both ask while hours are not saved.
  useUnsavedWhile("jadwal-staf", dirty > 0, `${dirty} perubahan jadwal belum disimpan dan akan hilang. Tetap pindah?`);
  const editable = days[6] >= today;
  const lines = rosterRows(staff);
  const held = (id: string, d: string) => edits[`${id}|${d}`] ?? cellFrom(shifts, id, d);
  // Searching hides rows and nothing else: every box stays in the form, and one that cannot be saved stays in sight.
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = (s: Staff) => !wanted || s.name.toLowerCase().includes(wanted) || days.some((d) => changed(s, d) && cellError(held(s.id, d)));
  const hiding = staff.some((s) => !shown(s));
  const large = staff.length > SMALL;
  const inRole = (head: string) => staff.filter((s) => ROLE_LABEL[firstRole(s.roles) ?? ""] === head && shown(s)).length;
  const headText = (head: string) => (large ? `${head} (${inRole(head)})` : head);
  // Into the form only: the same edits a press on each box would make, saved by Simpan Jadwal.
  const copy = (rows: ShiftRow[], from: string) => {
    if (hiding) return SEARCHING;
    const r = copyWeek({ staff: staff.map((s) => s.id), until: Object.fromEntries(staff.map((s) => [s.id, s.until ?? null])), days, today, previous: rows, back: (Date.parse(week) - Date.parse(from)) / 86_400_000, leave, closures, filled: (s, d) => !same(held(s, d), NONE) });
    setEdits((e) => ({ ...e, ...r.cells }));
    return copyMessage(r, from === addDays(week, -7) ? undefined : `minggu ${weekLabel(from)}`);
  };
  // How high the bar is while it stays in view: a box that gets the focus stops under it (`--bar`).
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = bar.current!;
    const measure = () => e.parentElement!.style.setProperty("--bar", getComputedStyle(e).position === "sticky" ? `${e.offsetHeight}px` : "0px");
    const seen = new ResizeObserver(measure);
    seen.observe(e);
    window.addEventListener("resize", measure); // a low window lets go of the bar without changing its height
    return () => { seen.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  const [brush, setBrush] = useState<CellValues | null>(null);
  const [said, setSaid] = useState("");
  const stored = (rows: ShiftRow[]) => rows.filter((r) => r.kind === "work").map((r) => cellFrom(rows, r.staffId, r.date));
  const [known] = useState(() => [...stored(shifts), ...stored(previous)]);
  const kinds = shiftChips(known, Object.values(edits));
  // A name takes the whole week; what Salin leaves alone (a day gone by, leave, a closed day, a day after the last one) is left alone here too.
  const fillRow = (s: Staff, v: CellValues) => {
    const ahead = days.filter((d) => d >= today);
    const open = ahead.filter((d) => !off(s, d) && !closures.some((c) => c.date === d && !c.from));
    setEdits((e) => ({ ...e, ...Object.fromEntries(open.map((d) => [`${s.id}|${d}`, v])) }));
    setSaid(`${s.name}: ${open.length} hari ${v.starts ? `diisi ${kindText(v)}` : "dikosongkan"}.${ahead.length > open.length ? ` ${ahead.length - open.length} hari cuti, libur cabang, atau setelah hari kerja terakhir dilewati.` : ""}`);
  };
  // The count is of the whole branch: the boxes as they stand now, and the stored hours of the roles that are not shown.
  const counted = all.length > SMALL && hours.length > 0 ? PERFORM.filter((r) => all.some((s) => firstRole(s.roles) === r)) : [];
  const count = (r: string, d: string, rows: ShiftRow[], away: (s: Staff) => boolean, shut: Shut[]) => {
    const who = new Map(all.filter((s) => firstRole(s.roles) === r).map((s) => [s.id, s]));
    const weekday = new Date(`${d}T12:00:00Z`).getUTCDay();
    return coverOf({ rows: rows.filter((x) => who.has(x.staffId)), away: (id) => away(who.get(id)!), open: hours.filter((h) => h.weekday === weekday).map((h) => ({ from: h.opens, to: h.closes })), shut: shut.filter((c) => c.date === d) });
  };
  const asRows = (d: string): ShiftRow[] => all.flatMap((s): ShiftRow[] => {
    const v = held(s.id, d);
    return cellError(v) ? [] : [{ staffId: s.id, date: d, kind: "work", starts: v.starts, ends: v.ends }];
  });
  const cover = (r: string, d: string) => count(r, d, asRows(d), (s) => off(s, d), closures);
  const coverBefore = (r: string, d: string) => { const b = addDays(d, -7); return count(r, b, previous.filter((x) => x.date === b), (s) => before.leave.some((l) => l.staffId === s.id && l.from <= b && b <= l.to), before.closures); };
  const counts = counted.map((r) => ({ r, days: days.map((d): Count => ({ now: cover(r, d), before: coverBefore(r, d) })) }));
  const name = (s: Staff) => {
    const who = <PersonCell name={s.name} staffId={s.id} role={bracket(s)} detail={roleOf(s)} />;
    if (!brush || !editable) return who;
    return <button type="button" aria-label={`Isi seminggu ${s.name}: ${kindText(brush)}`} onClick={() => fillRow(s, brush)} className="-mx-[5px] min-h-[44px] w-[calc(100%+10px)] min-w-0 cursor-pointer rounded-lg border border-border bg-background px-1 text-left shadow-xs transition-colors hover:bg-accent active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring">{who}</button>;
  };
  return (
    <>
      <CopyWeek week={week} previous={previous} copy={editable ? copy : undefined} title={title} print={print}
        search={large && <SearchInput aria-label="Cari staf di jadwal" placeholder="Cari staf…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
          wrapperClassName="flex-[1_1_11rem] @[60rem]:w-52 @[60rem]:flex-none" className="h-8 min-h-[calc(1lh+0.75rem)] max-md:h-[44px] pointer-coarse:h-[44px] md:text-sm" />}
        repeat={editable && repeat ? () => { if (dirty > 0) return "Simpan Jadwal dulu, lalu ulangi. Yang diulang adalah jadwal yang sudah tersimpan."; if (hiding) return SEARCHING; repeat(); return null; } : undefined} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
        <div ref={bar} data-slot="week-bar" className={cn("grid min-w-0 gap-2 py-2 @[52rem]:pb-0", STAYS)}>
          {editable && <ShiftChips kinds={kinds} brush={brush} setBrush={(v) => { setSaid(""); setBrush(v); }} said={said} />}
          <div role="group" aria-label="Pilih hari" className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))] gap-[2px] min-[375px]:gap-1 @[52rem]:hidden">
            {days.map((d) => (
              <button key={d} type="button" data-day={d} aria-pressed={d === day} aria-label={`${dayLabel(d)}${d === today ? ", hari ini" : ""}`} onClick={() => pickDay(scope, d)}
                className={cn("grid min-h-[44px] min-w-0 content-center justify-items-center rounded-lg border py-1 text-xs leading-4 transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  d === day ? "border-primary bg-tint-select font-semibold text-tint-ink" : "border-border bg-card text-muted-foreground hover:bg-accent active:bg-pressed")}>
                <span>{dayLabel(d).split(",")[0]}</span><span className="text-sm font-semibold tabular-nums">{Number(d.slice(8))}</span>
              </button>
            ))}
          </div>
          {/* Regular widths: the head of the grid, in its columns. The day is named for a screen reader at each section. */}
          <div aria-hidden="true" className={cn("hidden rounded-t-[var(--radius-group)] border border-border bg-card text-sm font-medium @[52rem]:grid", COLUMNS)}>
            <span className="px-3 py-2.5">Staf</span>
            {days.map((d) => (
              <span key={d} className="flex min-w-0 items-center justify-center gap-1.5">
                <span className="font-normal text-muted-foreground">{dayLabel(d).split(",")[0]}</span>
                <span className={cn("tabular inline-grid min-h-[1.75rem] place-items-center", d === today && "min-w-[1.75rem] rounded-full bg-primary font-semibold text-primary-foreground")}>{Number(d.slice(8))}</span>
              </span>
            ))}
          </div>
        </div>
        <div role="region" aria-label={`Kisi jadwal, minggu mulai ${dayLabel(week)}`} onKeyDown={(e) => { if (e.key === "Escape" && brush) setBrush(null); }}
          className={cn("grid min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-3 @[52rem]:rounded-t-none @[52rem]:border-t-0 @[52rem]:p-0 [&_button]:scroll-mt-[calc(64px+var(--notice,0px)+var(--bar,0px))]", COLUMNS)}>
          {/* Regular widths only: the staff column (text, no inputs). */}
          {lines.map((l, j) => "head" in l ? inRole(l.head) > 0 && (
            <span key={l.head} aria-hidden="true" className="hidden border-t border-border bg-muted/50 px-3 py-1.5 text-xs font-semibold text-muted-foreground @[52rem]:block @[52rem]:[grid-column:1/-1] @[52rem]:[grid-row:var(--r)]" style={at(j + 2, 1)}>{headText(l.head)}</span>
          ) : shown(l.staff) && (
            <div key={l.staff.id} aria-hidden={brush ? undefined : "true"} className={`hidden min-w-0 items-center border-t border-border px-3 py-2 @[52rem]:flex ${place}`} style={at(j + 2, 1)}>
              {name(l.staff)}
            </div>
          ))}
          <p role="status" data-slot="search-said" className="m-0 p-4 text-sm empty:hidden [overflow-wrap:anywhere] @[52rem]:[grid-column:1/-1] @[52rem]:[grid-row:2]">{wanted && !staff.some(shown) ? `Tidak ada staf bernama “${query.trim()}”.` : ""}</p>
          {days.map((d, i) => (
            <section key={d} aria-label={dayLabel(d)} className={cn("min-w-0 @[52rem]:contents", d === day ? "grid" : "hidden")}>
              <h3 className="m-0 pb-2 text-sm font-medium @[52rem]:sr-only">{`${dayLabel(d)}${d === today ? " · Hari ini" : ""}`}</h3>
              {lines.map((l, j) => { if ("head" in l) return inRole(l.head) > 0 && <h4 key={l.head} className="m-0 border-t border-border bg-muted/50 px-2 py-1.5 text-xs font-semibold text-muted-foreground @[52rem]:sr-only">{headText(l.head)}</h4>; const s = l.staff; return (
                <div key={s.id} className={!shown(s) ? "hidden" : `grid min-w-0 items-center gap-x-3 gap-y-1.5 border-t border-border py-2 @[18rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @[52rem]:grid-cols-[minmax(0,1fr)] @[52rem]:justify-items-center @[52rem]:px-1 @[52rem]:[&>*]:w-full ${d < today ? "@[52rem]:text-center" : ""} ${place}`} style={at(j + 2, i + 2)}>
                  <div className="min-w-0 @[52rem]:hidden">{name(s)}</div>
                  <Cell staff={s} date={d} v={held(s.id, d)} brush={brush} was={cellFrom(shifts, s.id, d)} changed={changed(s, d)} past={d < today} onLeave={off(s, d)}
                    onChange={(v) => { setSaid(brush ? `${s.name}, ${dayLabel(d)}: ${v.starts ? `diisi ${kindText(v)}` : "dikosongkan"}.` : ""); setEdits((e) => ({ ...e, [`${s.id}|${d}`]: v })); }} />
                </div>
              ); })}
              {counted.length > 0 && <h4 className="m-0 border-t border-border bg-muted/50 px-2 py-1.5 text-xs font-semibold text-muted-foreground @[52rem]:sr-only">{COVER_HEAD}</h4>}
              {counts.map((c, j) => <CoverCell key={c.r} label={ROLE_LABEL[c.r]} count={c.days[i]} className={place} style={at(lines.length + 3 + j, i + 2)} />)}
            </section>
          ))}
          {counted.length > 0 && <span aria-hidden="true" className="hidden border-t border-border bg-muted/50 px-3 py-1.5 text-xs font-semibold text-muted-foreground @[52rem]:block @[52rem]:[grid-column:1/-1] @[52rem]:[grid-row:var(--r)]" style={at(lines.length + 2, 1)}>{COVER_HEAD}</span>}
          {counts.map((c, j) => <span key={c.r} aria-hidden="true" className={`hidden content-center border-t border-border px-3 py-1.5 text-sm @[52rem]:grid ${place}`} style={at(lines.length + 3 + j, 1)}>{ROLE_LABEL[c.r]}{c.days.some((x) => low(x).includes(true)) && <span className="text-xs text-warning">minggu lalu</span>}</span>)}
        </div>
      </div>
      {editable ? (
        <>
          <p className={`${hintCls} m-0 max-w-[70ch]`}>Tekan kotak untuk mengisi jam kerja dan istirahat, kosongkan untuk libur. Pilih 24.00 untuk sampai tengah malam.{counted.length > 0 && " Baris bawah: petugas paling sedikit, tanpa yang cuti. Oranye: kurang dari setengah minggu lalu."}</p>
          <SaveBar sticky={dirty > 0 || Boolean(state.error || state.ok)} answer={state} details={<Conflicts s={state} />} note={dirty > 0 ? `${dirty} perubahan belum disimpan` : undefined} pending={pending}>Simpan Jadwal</SaveBar>
        </>
      ) : <p className={`${hintCls} m-0`}>Minggu ini sudah lewat, jadi jadwalnya tidak dapat diubah.</p>}
    </>
  );
}

const OVER = "Janji pasien pada hari itu tidak ikut berubah dan pasien tidak diberi tahu. Hubungi pasien dan pindahkan janjinya satu per satu di Janji Terdampak. Tetap catat tidak hadir?";

export function AddLeaveForm({ ctx, branch, staff, today, start }: { ctx: RenderedContext; branch: string; staff: Staff[]; today: string; start?: Record<string, string> }) {
  const [state, act, pending] = useActionState<JadwalState, FormData>(addLeaveAction, {});
  const v = state.error ? state.values ?? {} : state.ok ? {} : start ?? {};
  const affected = v.staff && v.from ? affectedHref(v.branch ?? branch, { kind: "staff", id: v.staff }, v.from, v.to || v.from) : null;
  return (
    <form action={act} aria-label="Catat ketidakhadiran" className="@container grid min-w-0 gap-3" key={state.n ?? 0}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="branch" value={branch} />
      <div className="grid min-w-0 gap-3 @[40rem]:grid-cols-2 items-start">
        <Field label="Staf">
          {(c) => (
            <FormCombobox {...c} name="staff" defaultValue={v.staff ?? ""} searchPlaceholder="Cari staf…">
              <option value="">Pilih staf</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </FormCombobox>
          )}
        </Field>
        <Field label="Jenis">
          {(c) => (
            <FormSelect {...c} name="kind" defaultValue={v.kind ?? "leave"}>
              {Object.entries(LEAVE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}
        </Field>
        <Field label="Tanggal" help="Untuk satu hari, pilih harinya saja.">{(c) => <FormDateRangePicker {...c} typed fromName="from" toName="to" min={today} defaultFrom={v.from ?? ""} defaultTo={v.to || v.from || ""} />}</Field>
      </div>
      <Field label="Alasan">{(c) => <input {...c} className={input} name="reason" defaultValue={v.reason ?? ""} placeholder="Tulis alasan ketidakhadiran" />}</Field>
      <FormNotice answer={state} />
      <Conflicts s={state} />
      {state.conflicts && state.conflicts.length > 0 && affected && (
        <Link href={affected} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>Lihat semua janji yang terdampak</Link>
      )}
      {state.affected && <Link href={state.affected} className={cn(buttonVariants({ size: "sm" }), "justify-self-start no-underline")}>Buka Janji Terdampak</Link>}
      {state.conflicts && <input type="hidden" name="shown" value={state.conflicts.map((c) => c.id).join(",")} />}
      <div className="flex min-w-0 flex-wrap justify-end gap-2">
        <Button type="submit" variant="outline" aria-disabled={pending}>Catat</Button>
        {/* Sakit or Izin over booked appointments (0472): recorded once the list was shown. After a change of staff, day or kind the server asks again. */}
        {state.conflicts && SUDDEN.includes(v.kind) && <ConfirmSubmit label="Tetap Catat" variant="outline" pending={pending} name="tetap" value="1" ask={OVER} />}
      </div>
    </form>
  );
}

// Batalkan opens a dialog that asks why; a refusal stays there with the reason as typed.
export function CancelLeave({ ctx, id, label }: { ctx: RenderedContext; id: string; label: string }) {
  const [state, act, pending] = useActionState<JadwalState, FormData>(cancelLeaveAction, {});
  const [open, setOpen] = useState(false);
  return (
    <>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger asChild><Button type="button" variant="ghost" size="sm">Batalkan<span className="sr-only">{` ${label}`}</span></Button></AlertDialogTrigger>
        <AlertDialogContent>
          <form action={act} aria-label={`Batalkan ${label}`} className="grid min-w-0 gap-4" key={state.n ?? 0}>
            <ContextFields ctx={ctx} />
            <input type="hidden" name="id" value={id} />
            <AlertDialogHeader>
              <AlertDialogTitle>{`Batalkan ${label}?`}</AlertDialogTitle>
              <AlertDialogDescription>Staf kembali bisa dijadwalkan pada hari itu.</AlertDialogDescription>
            </AlertDialogHeader>
            <Field label="Alasan pembatalan">{(c) => <input {...c} className={input} name="reason" defaultValue={state.error ? state.values?.reason ?? "" : ""} placeholder="Tulis alasan pembatalan" />}</Field>
            <FormNotice answer={state} /><Conflicts s={state} />
            <AlertDialogFooter>
              <AlertDialogCancel>Kembali</AlertDialogCancel>
              <Button type="submit" variant="destructive" aria-disabled={pending}>{pending ? "Membatalkan…" : "Batalkan"}</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// A leave that has begun is not cancelled any more: who is back early can be planned again from today (0341).
export function ReturnFromLeave({ ctx, id, label }: { ctx: RenderedContext; id: string; label: string }) {
  const [state, act, pending] = useActionState<JadwalState, FormData>(returnLeaveAction, {});
  return (
    <form action={act} aria-label={`Kembali bekerja, ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={id} />
      <ConfirmSubmit key={state.n ?? 0} label="Kembali Bekerja" variant="outline" pending={pending} ariaLabel={`Kembali bekerja, ${label}`} ask="Staf ini masuk lagi mulai hari ini? Hari yang sudah lewat tetap tercatat tidak masuk." />
      <FormNotice answer={state} />
    </form>
  );
}

// A leave asked by the staff member (0384): Setujui records it as Catat does, with the same refusals; Tolak opens a dialog that asks why.
export function AnswerLeaveRequest({ ctx, branch, r, label }: { ctx: RenderedContext; branch: string; r: LeaveRequest; label: string }) {
  // An answered request leaves the list with its form, so the answer is said under the page's title.
  const announce = useAnnounce();
  const answer = async (p: JadwalState, f: FormData) => { const s = await decideRequestAction(p, f); if (s.ok) announce(s.ok); return s; };
  const [yes, approve, approving] = useActionState<JadwalState, FormData>(answer, {});
  const [no, decline, declining] = useActionState<JadwalState, FormData>(answer, {});
  const [open, setOpen] = useState(false);
  const fields = <><ContextFields ctx={ctx} /><input type="hidden" name="id" value={r.id} /><input type="hidden" name="branch" value={branch} /></>;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <form action={approve} aria-label={`Setujui ${label}`}>
          {fields}<input type="hidden" name="answer" value="setuju" />
          {yes.conflicts && SUDDEN.includes(r.kind) ? (
            <>
              <input type="hidden" name="shown" value={yes.conflicts.map((c) => c.id).join(",")} />
              <ConfirmSubmit key={yes.n ?? 0} label="Tetap Setujui" ariaLabel={`Tetap Setujui ${label}`} variant="outline" pending={approving} name="tetap" value="1" ask={OVER} />
            </>
          ) : <Button type="submit" size="sm" disabled={r.past} aria-disabled={approving || r.past}>{approving ? "Menyimpan…" : "Setujui"}<span className="sr-only">{` ${label}`}</span></Button>}
        </form>
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogTrigger asChild><Button type="button" variant="outline" size="sm">Tolak<span className="sr-only">{` ${label}`}</span></Button></AlertDialogTrigger>
          <AlertDialogContent>
            <form action={decline} aria-label={`Tolak ${label}`} className="grid min-w-0 gap-4" key={no.n ?? 0}>
              {fields}<input type="hidden" name="answer" value="tolak" />
              <AlertDialogHeader>
                <AlertDialogTitle>{`Tolak ${label}?`}</AlertDialogTitle>
                <AlertDialogDescription>Staf mendapat pemberitahuan dan membaca alasan ini.</AlertDialogDescription>
              </AlertDialogHeader>
              <Field label="Alasan menolak">{(c) => <input {...c} className={input} name="reason" maxLength={500} defaultValue={no.error ? no.values?.reason ?? "" : ""} placeholder="Contoh: Hari itu hanya ada satu dokter" />}</Field>
              <FormNotice answer={no} />
              <AlertDialogFooter>
                <AlertDialogCancel>Kembali</AlertDialogCancel>
                <Button type="submit" variant="destructive" aria-disabled={declining}>{declining ? "Menolak…" : "Tolak"}</Button>
              </AlertDialogFooter>
            </form>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      <FormNotice answer={yes} />
      <Conflicts s={yes} />
    </div>
  );
}
