"use client";

import * as React from "react";
import { cn } from "cn";
import {
  CalendarIcon,
  CalendarRangeIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
} from "lucide-react";
import { PickerSheet } from "./picker-sheet";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./popover";
import { onFormReset } from "./form-reset";
import { useIsMobile } from "./use-mobile";

// Deterministic Indonesian calendar labels (SSR/client identical — zero ICU hydration drift).
// The frame around a typed field and its picker button. One ring, on what has the keyboard: the frame while the text is typed in,
// the button (inset, so it stays inside the frame) while the button has focus. Hover never repaints a focused or invalid frame.
const FRAME =
  "relative flex min-h-[var(--target)] w-full min-w-0 items-center rounded-md border bg-background shadow-xs transition-[border-color,box-shadow] has-[input:focus-visible]:ring-3";
const FRAME_VALID =
  "border-input not-has-[input:focus-visible]:hover:border-input-hover has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-ring/25";
const FRAME_INVALID = "border-destructive has-[input:focus-visible]:ring-destructive/25";
const FRAME_BUTTON =
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground active:bg-pressed active:text-foreground active:duration-0 focus-visible:-outline-offset-3!";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"] as const;
const MONTHS_FULL = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
] as const;
const WEEKDAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"] as const;

export type IsoParts = { y: number; m: number; d: number };

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH_RE = /^(\d{4})-(\d{2})$/;

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toIsoDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;
}

export function toIsoMonth(y: number, m: number): string {
  return `${String(y).padStart(4, "0")}-${pad2(m)}`;
}

export function parseIsoDate(iso: string | null | undefined): IsoParts | null {
  if (!iso) return null;
  const match = ISO_DATE_RE.exec(iso.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export function parseIsoMonth(iso: string | null | undefined): { y: number; m: number } | null {
  if (!iso) return null;
  const match = ISO_MONTH_RE.exec(iso.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) return null;
  return { y, m };
}

export function formatDateId(iso: string | null | undefined): string {
  const p = parseIsoDate(iso);
  if (!p) return "";
  return `${pad2(p.d)} ${MONTHS_SHORT[p.m - 1]} ${p.y}`;
}

export function formatMonthId(iso: string | null | undefined): string {
  const p = parseIsoMonth(iso);
  if (!p) return "";
  return `${MONTHS_FULL[p.m - 1]} ${p.y}`;
}

export function parseUserDateInput(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "";
  const direct = parseIsoDate(s);
  if (direct) return toIsoDate(direct.y, direct.m, direct.d);

  // DD/MM/YYYY, also with - . or spaces, and the eight digits alone (24122026)
  const dmy = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/.exec(s) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(s);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)) return toIsoDate(y, m, d);
    return null;
  }

  // "01 Nov 2026" or "1 November 2026"
  const named = /^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})$/.exec(s);
  if (named) {
    const d = Number(named[1]);
    const token = named[2].toLowerCase();
    const y = Number(named[3]);
    const mIdx = MONTHS_FULL.findIndex(
      (full, i) => full.toLowerCase() === token || MONTHS_SHORT[i].toLowerCase() === token,
    );
    if (mIdx >= 0 && d >= 1 && d <= daysInMonth(y, mIdx + 1)) return toIsoDate(y, mIdx + 1, d);
  }
  return null;
}

export function parseUserMonthInput(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "";
  const direct = parseIsoMonth(s);
  if (direct) return toIsoMonth(direct.y, direct.m);

  const my = /^(\d{1,2})[/-](\d{4})$/.exec(s);
  if (my) {
    const m = Number(my[1]);
    const y = Number(my[2]);
    if (m >= 1 && m <= 12) return toIsoMonth(y, m);
    return null;
  }

  const named = /^([a-zA-Z]+)\s+(\d{4})$/.exec(s);
  if (named) {
    const token = named[1].toLowerCase();
    const y = Number(named[2]);
    const mIdx = MONTHS_FULL.findIndex(
      (full, i) => full.toLowerCase() === token || MONTHS_SHORT[i].toLowerCase() === token,
    );
    if (mIdx >= 0) return toIsoMonth(y, mIdx + 1);
  }
  return null;
}

export function shiftIsoDays(iso: string, deltaDays: number): string {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + deltaDays));
  return toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function todayJakartaIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function nowJakartaTime(withSeconds = false): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const h = parts.find((p) => p.type === "hour")?.value ?? "00";
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  const s = parts.find((p) => p.type === "second")?.value ?? "00";
  return withSeconds ? `${h}:${m}:${s}` : `${h}:${m}`;
}

export type TimeParseOptions = { allowMidnightEnd?: boolean };

export function parseIsoTime(
  raw: string | null | undefined,
  opts?: TimeParseOptions,
): { hh: number; mm: number; ss: number; hasSec: boolean } | null {
  if (!raw) return null;
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] !== undefined ? Number(m[3]) : 0;
  if (opts?.allowMidnightEnd && hh === 24 && mm === 0 && ss === 0) {
    return { hh: 24, mm: 0, ss: 0, hasSec: m[3] !== undefined };
  }
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  return { hh, mm, ss, hasSec: m[3] !== undefined };
}

export function parseIsoDateTime(raw: string | null | undefined): { date: string; time: string } | null {
  if (!raw) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)$/.exec(raw.trim());
  if (!m) return null;
  if (!parseIsoDate(m[1]) || !parseIsoTime(m[2])) return null;
  return { date: m[1], time: m[2] };
}

export function formatDateTimeId(raw: string | null | undefined): string {
  const p = parseIsoDateTime(raw);
  if (!p) return "";
  return `${formatDateId(p.date)}, ${p.time}`;
}

export function parseUserDateTimeInput(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "";
  const direct = parseIsoDateTime(s);
  if (direct) return `${direct.date}T${direct.time}`;

  // "30 Nov 2026, 14:30" or "30/11/2026 14.30(.00)": the app prints times with a dot
  const split = /^(.+?)[,\s]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/.exec(s);
  if (split) {
    const d = parseUserDateInput(split[1]);
    const t = [split[2].padStart(2, "0"), split[3], split[4]].filter(Boolean).join(":");
    if (d && parseIsoTime(t)) return `${d}T${t}`;
  }
  return null;
}

export function parseUserTimeInput(raw: string, opts?: TimeParseOptions): string | null {
  const s = raw.trim();
  if (!s) return "";
  // 09.00, and without the dot: 0900, 900, or the hour alone (9)
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(s);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2] ?? 0);
  if (opts?.allowMidnightEnd && hh === 24 && mm === 0) return "24:00";
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function sanitizeTimeDraft(raw: string): string {
  return raw.replace(/[^0-9:.]+/g, "").slice(0, 5);
}

/** The form says this field is wrong (Field passes it when it has an error). */
const isWrong = (v?: boolean | "true" | "false") => v === true || v === "true";
function isDateDisabled(iso: string, min?: string, max?: string): boolean {
  if (min && iso < min) return true;
  if (max && iso > max) return true;
  return false;
}

function isMonthDisabled(isoMonth: string, min?: string, max?: string): boolean {
  const minM = min ? min.slice(0, 7) : undefined;
  const maxM = max ? max.slice(0, 7) : undefined;
  if (minM && isoMonth < minM) return true;
  if (maxM && isoMonth > maxM) return true;
  return false;
}

function buildMonthGrid(y: number, m: number): { iso: string; day: number; outside: boolean }[] {
  const firstDow = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Mon=0..Sun=6
  const totalDays = daysInMonth(y, m);
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const prevDays = daysInMonth(prevY, prevM);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;

  const cells: { iso: string; day: number; outside: boolean }[] = [];
  for (let i = firstDow - 1; i >= 0; i--) {
    const d = prevDays - i;
    cells.push({ iso: toIsoDate(prevY, prevM, d), day: d, outside: true });
  }
  for (let d = 1; d <= totalDays; d++) {
    cells.push({ iso: toIsoDate(y, m, d), day: d, outside: false });
  }
  const trailing = cells.length % 7 === 0 ? 0 : 7 - (cells.length % 7);
  for (let d = 1; d <= trailing; d++) {
    cells.push({ iso: toIsoDate(nextY, nextM, d), day: d, outside: true });
  }
  return cells;
}

function resolveLabelForInput(el: HTMLElement | null): string | null {
  if (!el) return null;
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  if (el.id) {
    const lbl = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`);
    const txt = lbl?.textContent?.trim();
    if (txt) return txt;
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const clone = wrapping.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(
        "button, input, select, textarea, [data-slot='form-date-wrapper'], [data-slot='form-month-wrapper'], [data-slot='form-datetime-wrapper'], [data-slot='form-time-wrapper']",
      )
      .forEach((n) => n.remove());
    const txt = clone.textContent?.trim();
    if (txt) return txt;
  }
  return null;
}

// What a person types into a picker (date, month, date and time, time). Text it cannot read stays in the field, says so once the field is
// left, and stops the send: the value it replaced is never sent in its place. A required field left empty stops the send too.
function useTypedText({ parse, commit, filled, required = false, disabled, says, onBack }: {
  parse: (raw: string) => string | null;
  commit: (value: string) => void;
  filled: boolean;
  required?: boolean;
  disabled: boolean;
  says: { unreadable: string; missing?: string };
  /** The form went back to its defaults. */
  onBack?: () => void;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [text, setText] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<"unreadable" | "missing" | null>(null);
  const noteId = React.useId();
  const unreadable = text !== null && parse(text) === null;
  const back = React.useEffectEvent(() => {
    setText(null);
    setProblem(null);
    onBack?.();
  });
  const stop = React.useEffectEvent((e: SubmitEvent) => {
    if (disabled || !(unreadable || (required && !filled))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    setProblem(unreadable ? "unreadable" : "missing");
    inputRef.current?.focus();
  });
  React.useEffect(() => {
    const form = inputRef.current?.closest("form");
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => stop(e);
    const offReset = onFormReset(form, () => back());
    form.addEventListener("submit", onSubmit, true);
    return () => {
      offReset();
      form.removeEventListener("submit", onSubmit, true);
    };
  }, []);
  return {
    inputRef,
    text,
    invalid: problem !== null,
    describedBy: (own?: string) => [own, problem && noteId].filter(Boolean).join(" ") || undefined,
    onType: (raw: string) => {
      setText(raw);
      setProblem(null);
      const next = parse(raw);
      if (next !== null) commit(next);
      return next;
    },
    onBlur: () => {
      if (text === null) return;
      if (unreadable) setProblem("unreadable");
      else setText(null);
    },
    /** A value chosen in the calendar or the list takes the place of what was typed. */
    pick: (value: string) => {
      commit(value);
      setText(null);
      setProblem(null);
    },
    /** A sheet without a trigger of its own gives the keyboard back to the field. */
    backToField: (e: Event) => {
      e.preventDefault();
      inputRef.current?.focus();
    },
    /** The same for the popover, unless the press that closed it chose another place. */
    backIfLost: (e: Event) => {
      e.preventDefault();
      if (!document.activeElement || document.activeElement === document.body) inputRef.current?.focus({ preventScroll: true });
    },
    note: problem && (
      <span id={noteId} role="alert" className="block text-xs text-destructive [overflow-wrap:anywhere]">
        {says[problem]}
      </span>
    ),
  };
}

const dayIn = (box: ParentNode | null, iso: string) => box?.querySelector<HTMLElement>(`[data-date="${iso}"]:not(:disabled)`) ?? null;
// A calendar opened by key: its chosen day, or today, takes the focus once it is drawn, and the arrow keys go on from there.
const intoCalendar = (iso: string) => setTimeout(() => dayIn(document.querySelector('[data-slot="popover-content"][data-state="open"]'), iso)?.focus({ preventScroll: true }), 50);

// ---------------------------------------------------------------------------
// Shared Calendar Grid (Apple iOS / macOS inline Month-Year switcher + 7-col)
// ---------------------------------------------------------------------------
function CalendarPanel({
  viewY,
  viewM,
  onViewChange,
  selected,
  rangeFrom,
  rangeTo,
  todayIso,
  min,
  max,
  touchLarge,
  onSelectDate,
  onClear,
  showClear,
}: {
  viewY: number;
  viewM: number;
  onViewChange: (y: number, m: number) => void;
  selected?: string;
  rangeFrom?: string;
  rangeTo?: string;
  todayIso: string;
  min?: string;
  max?: string;
  touchLarge?: boolean;
  onSelectDate: (iso: string) => void;
  onClear?: () => void;
  showClear?: boolean;
}) {
  const [mode, setMode] = React.useState<"days" | "monthYear">("days");
  const cells = React.useMemo(() => buildMonthGrid(viewY, viewM), [viewY, viewM]);

  // Arrow keys go from day to day and from week to week, also over the edge of the month: the next month is drawn first.
  const days = React.useRef<HTMLDivElement>(null);
  const goTo = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (goTo.current) dayIn(days.current, goTo.current)?.focus();
    goTo.current = null;
  }, [viewY, viewM]);
  const onDayKey = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const from = (e.target as HTMLElement).dataset.date;
    if (!step || !from) return;
    e.preventDefault();
    const next = shiftIsoDays(from, step);
    const to = parseIsoDate(next);
    if (!to || isDateDisabled(next, min, max)) return;
    if (to.y === viewY && to.m === viewM) return dayIn(days.current, next)?.focus();
    goTo.current = next;
    onViewChange(to.y, to.m);
  };

  const minY = min ? Number(min.slice(0, 4)) : 1920;
  const maxY = max ? Number(max.slice(0, 4)) : 2040;
  const [yearPageStart, setYearPageStart] = React.useState(() => Math.floor(viewY / 12) * 12);

  const prevMonth = () => {
    if (viewM === 1) onViewChange(viewY - 1, 12);
    else onViewChange(viewY, viewM - 1);
  };
  const nextMonth = () => {
    if (viewM === 12) onViewChange(viewY + 1, 1);
    else onViewChange(viewY, viewM + 1);
  };

  const todayDisabled = isDateDisabled(todayIso, min, max);
  const lo = rangeFrom && rangeTo ? (rangeFrom <= rangeTo ? rangeFrom : rangeTo) : rangeFrom;
  const hi = rangeFrom && rangeTo ? (rangeFrom <= rangeTo ? rangeTo : rangeFrom) : rangeTo;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 select-none">
      {/* Header: <  [November 2026 ▾]  > */}
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => (mode === "days" ? prevMonth() : setYearPageStart((y) => Math.max(minY, y - 12)))}
          aria-label={mode === "days" ? "Bulan sebelumnya" : "12 tahun sebelumnya"}
          className={cn(
            touchLarge ? "size-11" : "size-8",
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring outline-none",
          )}
        >
          <ChevronLeftIcon aria-hidden="true" className="size-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setMode((m) => {
              const next = m === "days" ? "monthYear" : "days";
              if (next === "monthYear") setYearPageStart(Math.floor(viewY / 12) * 12);
              return next;
            });
          }}
          className={cn(
            touchLarge ? "min-h-11 px-3 text-base" : "min-h-8 px-2.5 text-sm",
            "inline-flex cursor-pointer items-center gap-1 rounded-md font-medium text-foreground transition-colors hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring outline-none",
          )}
        >
          <span>{`${MONTHS_FULL[viewM - 1]} ${viewY}`}</span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn("size-3.5 text-muted-foreground transition-transform", mode === "monthYear" && "rotate-180")}
          />
        </button>

        <button
          type="button"
          onClick={() => (mode === "days" ? nextMonth() : setYearPageStart((y) => Math.min(maxY - 11, y + 12)))}
          aria-label={mode === "days" ? "Bulan berikutnya" : "12 tahun berikutnya"}
          className={cn(
            touchLarge ? "size-11" : "size-8",
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring outline-none",
          )}
        >
          <ChevronRightIcon aria-hidden="true" className="size-4" />
        </button>
      </div>

      {mode === "monthYear" ? (
        <div className="grid gap-3 pt-1">
          {/* Year quick-pick grid (12 years per page — instant birthdate/expiry jump) */}
          <div className="grid gap-1.5">
            <p className="m-0 px-1 text-xs font-medium text-muted-foreground">Tahun</p>
            <div className="grid grid-cols-4 gap-1">
              {Array.from({ length: 12 }, (_, i) => yearPageStart + i).map((yr) => {
                const disabledYr = yr < minY || yr > maxY;
                const active = yr === viewY;
                return (
                  <button
                    key={yr}
                    type="button"
                    disabled={disabledYr}
                    onClick={() => onViewChange(yr, viewM)}
                    className={cn(
                      touchLarge ? "min-h-11 text-sm" : "min-h-8 text-xs",
                      "cursor-pointer rounded-md font-medium tabular transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-transparent disabled:text-muted-foreground disabled:line-through",
                      active
                        ? "bg-primary text-primary-foreground hover:bg-tint-pressed active:bg-tint-active disabled:bg-muted"
                        : "text-foreground hover:bg-accent active:bg-pressed",
                    )}
                  >
                    {yr}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Month quick-pick grid */}
          <div className="grid gap-1.5 border-t border-border pt-2.5">
            <p className="m-0 px-1 text-xs font-medium text-muted-foreground">Bulan</p>
            <div className="grid grid-cols-4 gap-1">
              {MONTHS_SHORT.map((lbl, idx) => {
                const mNum = idx + 1;
                const disabledMo = isMonthDisabled(toIsoMonth(viewY, mNum), min, max);
                const active = mNum === viewM;
                return (
                  <button
                    key={lbl}
                    type="button"
                    disabled={disabledMo}
                    onClick={() => {
                      onViewChange(viewY, mNum);
                      setMode("days");
                    }}
                    className={cn(
                      touchLarge ? "min-h-11 text-sm" : "min-h-8 text-xs",
                      "cursor-pointer rounded-md font-medium transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-transparent disabled:text-muted-foreground disabled:line-through",
                      active
                        ? "bg-tint-select text-tint-ink disabled:bg-muted"
                        : "text-foreground hover:bg-accent active:bg-pressed",
                    )}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Weekday labels */}
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((w) => (
              <span key={w} className="py-1 text-xs font-medium text-muted-foreground">
                {w}
              </span>
            ))}
          </div>

          {/* Day cells */}
          <div ref={days} onKeyDown={onDayKey} className="grid grid-cols-7 gap-y-0.5" role="grid" aria-label={`${MONTHS_FULL[viewM - 1]} ${viewY}`}>
            {cells.map((c) => {
              const disabledDay = isDateDisabled(c.iso, min, max);
              const isSelected = Boolean(selected && c.iso === selected);
              const isRangeStart = Boolean(lo && c.iso === lo);
              const isRangeEnd = Boolean(hi && c.iso === hi);
              const inRange = Boolean(lo && hi && c.iso > lo && c.iso < hi);
              const isToday = c.iso === todayIso;
              const isEndpoint = isSelected || isRangeStart || isRangeEnd;

              return (
                <div
                  key={c.iso}
                  className={cn(
                    // Compact sheet: no side padding, so a 44 px day fits the 1/7 column (390 px sheet: 47.4 px). With p-0.5 the
                    // flex button shrank to 43.4 px wide (HYG-AUDIT-61). lazy: viewports under 366 px still squeeze it; the
                    // upgrade is narrower sheet padding there.
                    touchLarge ? "flex items-center justify-center py-0.5" : "flex items-center justify-center p-0.5",
                    inRange && "bg-tint-select",
                    isRangeStart && hi && lo !== hi && "rounded-l-md bg-tint-select",
                    isRangeEnd && lo && lo !== hi && "rounded-r-md bg-tint-select",
                  )}
                >
                  <button
                    type="button"
                    disabled={disabledDay}
                    data-date={c.iso}
                    aria-label={formatDateId(c.iso)}
                    aria-pressed={isEndpoint || undefined}
                    onClick={() => onSelectDate(c.iso)}
                    className={cn(
                      // F-coarse: on a touch pointer a day is 44 x 44 px at any width; the popovers below widen to fit 7 of them.
                      touchLarge ? "size-[44px] text-base" : "size-9 text-sm pointer-coarse:size-11",
                      "inline-flex cursor-pointer items-center justify-center rounded-md font-normal tabular transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-transparent disabled:text-muted-foreground disabled:line-through",
                      isEndpoint
                        ? "bg-primary text-primary-foreground hover:bg-tint-pressed active:bg-tint-active disabled:bg-muted"
                        : inRange
                          ? "text-tint-ink hover:bg-tint-select-hover active:bg-tint-select-active"
                          : c.outside
                            ? "text-muted-foreground hover:bg-accent active:bg-pressed"
                            : "text-foreground hover:bg-accent active:bg-pressed",
                      isToday && !isEndpoint && cn("font-medium", !inRange && "bg-tint-select"),
                    )}
                  >
                    {c.day}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Footer shortcuts */}
          <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
            <button
              type="button"
              disabled={todayDisabled}
              onClick={() => {
                const p = parseIsoDate(todayIso);
                if (p) onViewChange(p.y, p.m);
                onSelectDate(todayIso);
              }}
              className={cn("inline-flex cursor-pointer", touchLarge ? "min-h-11" : "min-h-8", "items-center rounded-md px-2.5 text-xs font-medium text-primary transition-colors hover:bg-accent disabled:pointer-events-none disabled:text-muted-foreground")}
            >
              Hari ini
            </button>
            {showClear && onClear && (
              <button
                type="button"
                onClick={onClear}
                className={cn("inline-flex cursor-pointer", touchLarge ? "min-h-11" : "min-h-8", "items-center rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent active:bg-pressed hover:text-foreground")}
              >
                Hapus
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. FormDatePicker — Single Date Picker (Desktop Popover / Mobile iOS Sheet)
// ---------------------------------------------------------------------------
export type FormDatePickerProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (iso: string) => void;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  sheetTitle?: string;
  className?: string;
  wrapperClassName?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
};

export function FormDatePicker({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  onChange,
  min,
  max,
  required = false,
  disabled = false,
  placeholder = "Pilih tanggal",
  sheetTitle,
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: FormDatePickerProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);

  const isControlled = value !== undefined;
  const initialIso = parseIsoDate(defaultValue) ? defaultValue! : "";
  // null follows the current defaultValue, as a native field follows its default until the user changes it; a form reset returns
  // to null. React resets a form after every action in the commit that carries the refreshed defaults, before this component's
  // reset listener is re-subscribed, so a reset to a captured default would show the previous stored value (HYG-AUDIT-87, the
  // FormSelect rule of HYG-AUDIT-86).
  const [internalIso, setInternalIso] = React.useState<string | null>(null);
  const resolvedIso = isControlled ? (parseIsoDate(value) ? value : value === "" ? "" : value) : (internalIso ?? initialIso);

  const todayIso = React.useMemo(() => todayJakartaIso(), []);
  const seedParts = parseIsoDate(resolvedIso) ?? parseIsoDate(max) ?? parseIsoDate(min) ?? parseIsoDate(todayIso) ?? { y: 2026, m: 1, d: 1 };
  const [viewY, setViewY] = React.useState(seedParts.y);
  const [viewM, setViewM] = React.useState(seedParts.m);

  const commitIso = React.useCallback(
    (nextIso: string) => {
      if (!isControlled) setInternalIso(nextIso);
      onValueChange?.(nextIso);
      if (onChange) {
        const synthetic = {
          target: { value: nextIso, name: name ?? "" },
          currentTarget: { value: nextIso, name: name ?? "" },
        } as unknown as React.ChangeEvent<HTMLInputElement>;
        onChange(synthetic);
      }
    },
    [isControlled, onValueChange, onChange, name],
  );

  const typed = useTypedText({
    parse: parseUserDateInput,
    commit: commitIso,
    filled: parseIsoDate(resolvedIso) !== null,
    required,
    disabled,
    says: { unreadable: "Tanggal tidak terbaca. Contoh: 23/12/2026.", missing: "Pilih tanggal terlebih dahulu." },
    onBack: () => { if (!isControlled) setInternalIso(null); },
  });
  const { inputRef } = typed;

  const openPicker = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        const p = parseIsoDate(resolvedIso) ?? parseIsoDate(todayIso);
        if (p) {
          setViewY(p.y);
          setViewM(p.m);
        }
        if (isMobile && !sheetTitle) {
          setAutoTitle(resolveLabelForInput(inputRef.current));
        }
      }
      setOpen(nextOpen);
    },
    [resolvedIso, todayIso, isMobile, sheetTitle, inputRef],
  );

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const p = parseIsoDate(typed.onType(e.target.value));
    if (p) {
      setViewY(p.y);
      setViewM(p.m);
    }
  };

  const isInvalid = typed.invalid || isWrong(ariaInvalid);

  // The wrapper's min-height (border-box) is the field's height; the input and the calendar button stretch to it instead of adding
  // their own, so the field is exactly as tall as a select beside it, not 2 px taller from the border (same in the month and
  // date-time pickers below).
  const controlField = (
    <span
      className={cn(
        FRAME,
        disabled && "pointer-events-none bg-muted shadow-none",
        isInvalid ? FRAME_INVALID : FRAME_VALID,
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "text"}
        autoComplete="off"
        value={typed.text ?? formatDateId(resolvedIso)}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={typed.describedBy(ariaDescribedBy)}
        aria-required={required || undefined}
        aria-invalid={isInvalid || undefined}
        data-slot="date-input"
        data-iso={resolvedIso}
        onChange={handleTextChange}
        onBlur={typed.onBlur}
        onClick={() => !disabled && openPicker(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (open) intoCalendar(parseIsoDate(resolvedIso) ? resolvedIso : todayIso);
            else openPicker(true);
          } else if (e.key === "Escape" && open) {
            setOpen(false);
          }
        }}
        className="self-stretch w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none disabled:text-muted-foreground focus-visible:border-transparent focus-visible:shadow-none"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openPicker(!open);
          if (e.detail === 0 && !open) intoCalendar(parseIsoDate(resolvedIso) ? resolvedIso : todayIso);
        }}
        className={cn(FRAME_BUTTON, "self-stretch min-w-[var(--target)]")}
      >
        <CalendarIcon aria-hidden="true" className="size-4" />
        <span className="sr-only">Buka kalender</span>
      </button>
    </span>
  );

  const calendarNode = (
    <CalendarPanel
      viewY={viewY}
      viewM={viewM}
      onViewChange={(y, m) => {
        setViewY(y);
        setViewM(m);
      }}
      selected={resolvedIso || undefined}
      todayIso={todayIso}
      min={min}
      max={max}
      touchLarge={isMobile}
      showClear={!required && Boolean(resolvedIso)}
      onSelectDate={(iso) => {
        typed.pick(iso);
        setOpen(false);
      }}
      onClear={() => {
        typed.pick("");
        setOpen(false);
      }}
    />
  );

  const titleText = sheetTitle ?? autoTitle ?? placeholder;

  return (
    <span data-slot="form-date-wrapper" className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}>
      {name && <input type="hidden" name={name} value={resolvedIso} disabled={disabled} />}
      <Popover open={open && !isMobile} onOpenChange={openPicker}>
        <PopoverAnchor asChild>{controlField}</PopoverAnchor>
        <PopoverContent
          align="start"
          onClick={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={typed.backIfLost}
          onInteractOutside={(e) => {
            if (inputRef.current && e.target instanceof Node && inputRef.current.closest("[data-slot='form-date-wrapper']")?.contains(e.target)) {
              e.preventDefault();
            }
          }}
          className="w-[19.5rem] p-3 pointer-coarse:w-[22.5rem]"
        >
          {calendarNode}
        </PopoverContent>
      </Popover>
      {isMobile && (
        <PickerSheet
          slot="date-sheet"
          open={open}
          onOpenChange={openPicker}
          title={titleText}
          description="Pilih tanggal pada kalender."
          onCloseAutoFocus={typed.backToField}
        >
          <div className="overflow-y-auto p-[16px]">
            <div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px]">
              {calendarNode}
            </div>
          </div>
        </PickerSheet>
      )}
      {typed.note}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 2. FormDateRangePicker — Period Range Picker with 1-Click Presets
// ---------------------------------------------------------------------------
export type DateRangePreset = {
  id: string;
  label: string;
  from: string;
  to: string;
};

export function buildDateRangePresets(anchorIso: string, maxIso?: string): DateRangePreset[] {
  const cap = maxIso && maxIso < anchorIso ? maxIso : anchorIso;
  const p = parseIsoDate(cap) ?? { y: 2026, m: 11, d: 30 };
  const firstOfMonth = toIsoDate(p.y, p.m, 1);
  const prevY = p.m === 1 ? p.y - 1 : p.y;
  const prevM = p.m === 1 ? 12 : p.m - 1;
  const prevMonthStart = toIsoDate(prevY, prevM, 1);
  const prevMonthEnd = toIsoDate(prevY, prevM, daysInMonth(prevY, prevM));
  const yearStart = toIsoDate(p.y, 1, 1);

  return [
    { id: "today", label: "Hari ini", from: cap, to: cap },
    { id: "7d", label: "7 hari terakhir", from: shiftIsoDays(cap, -6), to: cap },
    { id: "30d", label: "30 hari terakhir", from: shiftIsoDays(cap, -29), to: cap },
    { id: "this_month", label: "Bulan ini", from: firstOfMonth, to: cap },
    { id: "last_month", label: "Bulan lalu", from: prevMonthStart, to: prevMonthEnd },
    { id: "ytd", label: "Tahun ini", from: yearStart, to: cap },
  ];
}

export type FormDateRangePickerProps = {
  id?: string;
  fromName?: string;
  toName?: string;
  defaultFrom?: string;
  defaultTo?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  sheetTitle?: string;
  className?: string;
  wrapperClassName?: string;
  "aria-label"?: string;
};

export function FormDateRangePicker({
  id,
  fromName = "dari",
  toName = "sampai",
  defaultFrom = "",
  defaultTo = "",
  min,
  max,
  disabled = false,
  sheetTitle = "Pilih periode",
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
}: FormDateRangePickerProps) {
  const isMobile = useIsMobile();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);

  const [from, setFrom] = React.useState(defaultFrom);
  const [to, setTo] = React.useState(defaultTo);
  const [pickingEnd, setPickingEnd] = React.useState(false);

  const todayIso = React.useMemo(() => max ?? todayJakartaIso(), [max]);
  const presets = React.useMemo(() => buildDateRangePresets(todayIso, max), [todayIso, max]);
  const activePresetId = React.useMemo(() => {
    const exactMonth = presets.find((pr) => pr.id === "this_month" && pr.from === from && pr.to === to);
    if (exactMonth) return exactMonth.id;
    return presets.find((pr) => pr.from === from && pr.to === to)?.id ?? null;
  }, [presets, from, to]);
  const seed = parseIsoDate(to) ?? parseIsoDate(from) ?? parseIsoDate(todayIso) ?? { y: 2026, m: 11, d: 1 };
  const [viewY, setViewY] = React.useState(seed.y);
  const [viewM, setViewM] = React.useState(seed.m);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      const p = parseIsoDate(to) ?? parseIsoDate(from) ?? parseIsoDate(todayIso);
      if (p) {
        setViewY(p.y);
        setViewM(p.m);
      }
      setPickingEnd(false);
    }
    setOpen(next);
  };

  const applyPreset = (pr: DateRangePreset) => {
    setFrom(pr.from);
    setTo(pr.to);
    setPickingEnd(false);
    const p = parseIsoDate(pr.to);
    if (p) {
      setViewY(p.y);
      setViewM(p.m);
    }
    setOpen(false);
  };

  const handleDayClick = (iso: string) => {
    if (!pickingEnd) {
      setFrom(iso);
      setTo(iso);
      setPickingEnd(true);
    } else {
      if (iso < from) {
        setTo(from);
        setFrom(iso);
      } else {
        setTo(iso);
      }
      setPickingEnd(false);
      setOpen(false);
    }
  };

  const labelText =
    from && to
      ? from === to
        ? formatDateId(from)
        : `${formatDateId(from)} – ${formatDateId(to)}`
      : from
        ? `${formatDateId(from)} – …`
        : "Pilih periode";

  const triggerBtn = (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-label={ariaLabel}
      disabled={disabled}
      data-slot="date-range-trigger"
      onClick={isMobile ? () => handleOpenChange(true) : undefined}
      className={cn(
        "flex min-h-[var(--target)] w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-left text-[length:var(--control-text)] leading-5 text-foreground shadow-xs transition-[border-color,box-shadow] outline-none select-none hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none",
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <CalendarRangeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 tabular">{labelText}</span>
      </span>
      <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const rangeBadge = (
    <div className="flex items-center justify-between gap-2 rounded-md bg-muted/70 px-2.5 py-1.5 text-xs">
      <span className={cn("tabular", !pickingEnd ? "font-medium text-foreground" : "text-muted-foreground")}>
        Dari: {formatDateId(from) || "—"}
      </span>
      <span className="text-muted-foreground">→</span>
      <span className={cn("tabular", pickingEnd ? "font-medium text-foreground" : "text-muted-foreground")}>
        Sampai: {formatDateId(to) || "—"}
      </span>
    </div>
  );

  return (
    <span data-slot="form-date-range-wrapper" className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}>
      <input type="hidden" name={fromName} value={from} disabled={disabled} />
      <input type="hidden" name={toName} value={to} disabled={disabled} />
      {isMobile ? (
        <>
          {triggerBtn}
          <PickerSheet
            slot="date-range-sheet"
            open={open}
            onOpenChange={handleOpenChange}
            title={sheetTitle}
            description="Pilih rentang tanggal awal dan akhir periode."
            closeLabel="Selesai"
            onCloseAutoFocus={(e) => {
              if (triggerRef.current?.isConnected) {
                e.preventDefault();
                triggerRef.current.focus();
              }
            }}
          >
            <div className="grid gap-3 overflow-y-auto p-4">
              <div className="flex flex-wrap gap-1.5">
                {presets.map((pr) => {
                  const active = pr.id === activePresetId;
                  return (
                    <button
                      key={pr.id}
                      type="button"
                      data-preset={pr.id}
                      onClick={() => applyPreset(pr)}
                      className={cn(
                        "inline-flex min-h-[44px] cursor-pointer items-center rounded-md border px-3 text-xs font-medium transition-colors",
                        active
                          ? "border-transparent bg-tint-select text-tint-ink disabled:bg-muted"
                          : "border-border bg-card text-foreground active:bg-muted",
                      )}
                    >
                      {pr.label}
                    </button>
                  );
                })}
              </div>
              <div className="grid gap-2.5 rounded-[var(--radius-group)] border border-border bg-card p-3">
                {rangeBadge}
                <CalendarPanel
                  viewY={viewY}
                  viewM={viewM}
                  onViewChange={(y, m) => {
                    setViewY(y);
                    setViewM(m);
                  }}
                  rangeFrom={from}
                  rangeTo={to}
                  todayIso={todayIso}
                  min={min}
                  max={max}
                  touchLarge={true}
                  onSelectDate={handleDayClick}
                />
              </div>
            </div>
          </PickerSheet>
        </>
      ) : (
        <Popover open={open} onOpenChange={handleOpenChange}>
          <PopoverTrigger asChild>{triggerBtn}</PopoverTrigger>
          <PopoverContent
            align="start"
            onClick={(e) => e.stopPropagation()}
            className="w-auto max-w-[calc(100vw-2rem)] p-0"
          >
            <div className="flex flex-col sm:flex-row">
              <div className="grid content-start gap-1 border-b border-border p-2 sm:w-40 sm:border-r sm:border-b-0">
                <p className="m-0 px-2.5 py-1 text-xs font-medium text-muted-foreground">Pilih cepat</p>
                {presets.map((pr) => {
                  const active = pr.id === activePresetId;
                  return (
                    <button
                      key={pr.id}
                      type="button"
                      data-preset={pr.id}
                      onClick={() => applyPreset(pr)}
                      className={cn(
                        "flex min-h-[32px] w-full cursor-pointer items-center rounded-md px-2.5 text-left text-sm transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "bg-tint-select text-tint-ink disabled:bg-muted"
                          : "text-foreground hover:bg-accent active:bg-pressed",
                      )}
                    >
                      {pr.label}
                    </button>
                  );
                })}
              </div>
              <div className="grid w-[19rem] gap-2.5 p-3 pointer-coarse:w-[22.5rem]">
                {rangeBadge}
                <CalendarPanel
                  viewY={viewY}
                  viewM={viewM}
                  onViewChange={(y, m) => {
                    setViewY(y);
                    setViewM(m);
                  }}
                  rangeFrom={from}
                  rangeTo={to}
                  todayIso={todayIso}
                  min={min}
                  max={max}
                  onSelectDate={handleDayClick}
                />
              </div>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 3. FormMonthPicker — Indonesian Month Picker (YYYY-MM)
// ---------------------------------------------------------------------------
export type FormMonthPickerProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (isoMonth: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  sheetTitle?: string;
  className?: string;
  wrapperClassName?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
};

export function FormMonthPicker({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  required = false,
  disabled = false,
  placeholder = "Pilih bulan",
  sheetTitle,
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: FormMonthPickerProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);

  const isControlled = value !== undefined;
  const initialIso = parseIsoMonth(defaultValue) ? defaultValue! : "";
  const [internalIso, setInternalIso] = React.useState(initialIso);
  const resolvedIso = isControlled ? value : internalIso;

  const thisMonthIso = React.useMemo(() => todayJakartaIso().slice(0, 7), []);
  const seed = parseIsoMonth(resolvedIso) ?? parseIsoMonth(max) ?? parseIsoMonth(thisMonthIso) ?? { y: 2026, m: 11 };
  const [viewY, setViewY] = React.useState(seed.y);

  const commitMonth = React.useCallback(
    (next: string) => {
      if (!isControlled) setInternalIso(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  const typed = useTypedText({
    parse: parseUserMonthInput,
    commit: commitMonth,
    filled: parseIsoMonth(resolvedIso) !== null,
    required,
    disabled,
    says: { unreadable: "Bulan tidak terbaca. Contoh: 12/2026.", missing: "Pilih bulan terlebih dahulu." },
  });
  const isInvalid = typed.invalid || isWrong(ariaInvalid);
  const { inputRef } = typed;

  const openPicker = (nextOpen: boolean) => {
    if (nextOpen) {
      const p = parseIsoMonth(resolvedIso) ?? parseIsoMonth(thisMonthIso);
      if (p) setViewY(p.y);
      if (isMobile && !sheetTitle) setAutoTitle(resolveLabelForInput(inputRef.current));
    }
    setOpen(nextOpen);
  };

  const monthGrid = (
    <div className="grid gap-3 select-none">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setViewY((y) => y - 1)}
          aria-label="Tahun sebelumnya"
          className={cn(
            isMobile ? "size-10" : "size-8",
            "inline-flex cursor-pointer items-center justify-center rounded-md text-foreground hover:bg-accent active:bg-pressed",
          )}
        >
          <ChevronLeftIcon aria-hidden="true" className="size-4" />
        </button>
        <span className="text-sm font-semibold tabular text-foreground">{viewY}</span>
        <button
          type="button"
          onClick={() => setViewY((y) => y + 1)}
          aria-label="Tahun berikutnya"
          className={cn(
            isMobile ? "size-10" : "size-8",
            "inline-flex cursor-pointer items-center justify-center rounded-md text-foreground hover:bg-accent active:bg-pressed",
          )}
        >
          <ChevronRightIcon aria-hidden="true" className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {MONTHS_SHORT.map((lbl, idx) => {
          const iso = toIsoMonth(viewY, idx + 1);
          const disabledMo = isMonthDisabled(iso, min, max);
          const active = iso === resolvedIso;
          return (
            <button
              key={iso}
              type="button"
              disabled={disabledMo}
              data-month={iso}
              onClick={() => {
                typed.pick(iso);
                setOpen(false);
              }}
              className={cn(
                isMobile ? "min-h-11 text-base" : "min-h-9 text-sm",
                "cursor-pointer rounded-md font-medium transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-transparent disabled:text-muted-foreground disabled:line-through",
                active
                  ? "bg-primary text-primary-foreground hover:bg-tint-pressed active:bg-tint-active disabled:bg-muted"
                  : "text-foreground hover:bg-accent active:bg-pressed",
              )}
            >
              {lbl}
            </button>
          );
        })}
      </div>
    </div>
  );

  const controlField = (
    <span
      className={cn(
        FRAME,
        disabled && "pointer-events-none bg-muted shadow-none",
        isInvalid ? FRAME_INVALID : FRAME_VALID,
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "text"}
        autoComplete="off"
        value={typed.text ?? formatMonthId(resolvedIso)}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={typed.describedBy(ariaDescribedBy)}
        aria-required={required || undefined}
        aria-invalid={isInvalid || undefined}
        data-slot="month-input"
        data-iso={resolvedIso}
        onChange={(e) => typed.onType(e.target.value)}
        onBlur={typed.onBlur}
        onClick={() => !disabled && openPicker(true)}
        className="self-stretch w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none disabled:text-muted-foreground focus-visible:border-transparent focus-visible:shadow-none"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openPicker(!open);
        }}
        className={cn(FRAME_BUTTON, "self-stretch min-w-[var(--target)]")}
      >
        <CalendarIcon aria-hidden="true" className="size-4" />
        <span className="sr-only">Pilih bulan</span>
      </button>
    </span>
  );

  const titleText = sheetTitle ?? autoTitle ?? placeholder;

  return (
    <span data-slot="form-month-wrapper" className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}>
      {name && <input type="hidden" name={name} value={resolvedIso} disabled={disabled} />}
      <Popover open={open && !isMobile} onOpenChange={openPicker}>
        <PopoverAnchor asChild>{controlField}</PopoverAnchor>
        <PopoverContent
          align="start"
          onClick={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={typed.backIfLost}
          onInteractOutside={(e) => {
            if (inputRef.current && e.target instanceof Node && inputRef.current.closest("[data-slot='form-month-wrapper']")?.contains(e.target)) {
              e.preventDefault();
            }
          }}
          className="w-64 p-3"
        >
          {monthGrid}
        </PopoverContent>
      </Popover>
      {isMobile && (
        <PickerSheet
          slot="month-sheet"
          open={open}
          onOpenChange={openPicker}
          title={titleText}
          description="Pilih bulan dan tahun."
          onCloseAutoFocus={typed.backToField}
        >
          <div className="p-4">
            <div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px]">
              {monthGrid}
            </div>
          </div>
        </PickerSheet>
      )}
      {typed.note}
    </span>
  );
}


// ---------------------------------------------------------------------------
// Shared 24-Hour GMT+7 (WIB) Hour + Full Minute Dropdown Panel
// ---------------------------------------------------------------------------
const ALL_MINUTES = Array.from({ length: 60 }, (_, i) => i);
const QUICK_MINUTES = [0, 15, 30, 45] as const;

function TimeColumnsPanel({
  hh,
  mm,
  hasValue,
  min,
  max,
  allowMidnightEnd = false,
  tzLabel = "WIB · GMT+7",
  touchLarge = false,
  compactHeight = false,
  onSelect,
  onNow,
  onClear,
  onDone,
}: {
  hh: number;
  mm: number;
  hasValue: boolean;
  min?: string;
  max?: string;
  allowMidnightEnd?: boolean;
  tzLabel?: string;
  touchLarge?: boolean;
  compactHeight?: boolean;
  onSelect: (nextH: number, nextM: number) => void;
  onNow?: () => void;
  onClear?: () => void;
  onDone?: () => void;
}) {
  const minParsed = min ? parseIsoTime(min) : null;
  const maxParsed = max ? parseIsoTime(max, { allowMidnightEnd }) : null;
  const minH = minParsed ? minParsed.hh : 0;
  const maxH = maxParsed ? maxParsed.hh : allowMidnightEnd ? 24 : 23;
  const minStr = min ? min.slice(0, 5) : undefined;
  const maxStr = max ? max.slice(0, 5) : undefined;

  const hours = React.useMemo(() => {
    const out: number[] = [];
    for (let h = minH; h <= maxH; h++) out.push(h);
    return out;
  }, [minH, maxH]);

  const hourColRef = React.useRef<HTMLDivElement>(null);
  const minColRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const centerSelected = (container: HTMLDivElement | null, attr: string, val: number) => {
      if (!container) return;
      const btn = container.querySelector<HTMLElement>(`[data-${attr}="${val}"]`);
      if (btn) {
        container.scrollTop = Math.max(0, btn.offsetTop - container.clientHeight / 2 + btn.clientHeight / 2);
      }
    };
    centerSelected(hourColRef.current, "hour", hh);
    centerSelected(minColRef.current, "minute", mm);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nowStr = React.useMemo(() => nowJakartaTime(false), []);
  const nowDisabled = Boolean((minStr && nowStr < minStr) || (maxStr && nowStr > maxStr));

  const isMinuteDisabled = (hour: number, minute: number) => {
    if (hour === 24 && minute !== 0) return true;
    const candidate = `${pad2(hour)}:${pad2(minute)}`;
    return Boolean((minStr && candidate < minStr) || (maxStr && candidate > maxStr));
  };

  const clampMinuteForHour = (hour: number, preferredMin: number) => {
    if (hour === 24) return 0;
    if (!isMinuteDisabled(hour, preferredMin)) return preferredMin;
    const firstValid = ALL_MINUTES.find((m) => !isMinuteDisabled(hour, m));
    return firstValid ?? 0;
  };

  const colHeight = compactHeight ? "max-h-40" : touchLarge ? "max-h-56" : "max-h-48";
  const rowSize = touchLarge ? "min-h-11 text-base" : "min-h-8 text-sm";

  return (
    <div className="grid min-w-0 gap-2.5 select-none" data-slot="time-columns-panel">
      {/* Header: Selected time + GMT+7 / WIB badge */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground tabular">
          {hasValue ? `${pad2(hh)}:${pad2(mm)}` : "--:--"}
        </span>
        <span className="inline-flex items-center rounded-full bg-tint-select px-2 py-0.5 text-xs font-medium text-tint-ink">
          {tzLabel}
        </span>
      </div>

      {/* Quick minute presets (+ 24:00 when closing/shift-end allows midnight) */}
      <div className="flex flex-wrap items-center gap-1">
        {QUICK_MINUTES.map((m) => {
          const targetH = hh === 24 ? 23 : hh;
          const disabledM = isMinuteDisabled(targetH, m);
          const active = hasValue && hh !== 24 && mm === m;
          return (
            <button
              key={m}
              type="button"
              disabled={disabledM}
              onClick={() => onSelect(targetH, m)}
              className={cn(
                touchLarge ? "min-h-11 px-2.5 text-sm" : "min-h-7 px-2 text-xs",
                "flex-1 cursor-pointer rounded-md border font-medium tabular transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-transparent disabled:text-muted-foreground disabled:line-through",
                active
                  ? "border-transparent bg-tint-select text-tint-ink disabled:bg-muted"
                  : "border-border bg-background text-muted-foreground hover:bg-accent active:bg-pressed hover:text-foreground",
              )}
            >
              :{pad2(m)}
            </button>
          );
        })}
        {allowMidnightEnd && (
          <button
            type="button"
            onClick={() => onSelect(24, 0)}
            className={cn(
              touchLarge ? "min-h-11 px-2.5 text-sm" : "min-h-7 px-2 text-xs",
              "cursor-pointer rounded-md border font-medium tabular transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring",
              hasValue && hh === 24
                ? "border-primary bg-primary text-primary-foreground hover:bg-tint-pressed active:bg-tint-active"
                : "border-border bg-background text-muted-foreground hover:bg-accent active:bg-pressed hover:text-foreground",
            )}
          >
            24:00
          </button>
        )}
      </div>

      {/* 2-Column 24-Hour (00–23) + Full Minute (00–59) Dropdown Lists */}
      <div className="grid grid-cols-2 gap-2">
        <div className="grid min-w-0 gap-1">
          <span className="px-1 text-xs font-medium text-muted-foreground">
            Jam (24j)
          </span>
          <div
            ref={hourColRef}
            role="listbox"
            aria-label="Pilih jam (format 24 jam WIB)"
            className={cn(
              colHeight,
              "relative grid gap-0.5 overflow-y-auto overscroll-contain rounded-md border border-border bg-muted/30 p-1",
            )}
          >
            {hours.map((h) => {
              const active = hasValue && hh === h;
              return (
                <button
                  key={h}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-hour={h}
                  onClick={() => onSelect(h, clampMinuteForHour(h, mm))}
                  className={cn(
                    rowSize,
                    "w-full cursor-pointer rounded-md text-center font-medium tabular transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-primary text-primary-foreground hover:bg-tint-pressed active:bg-tint-active disabled:bg-muted"
                      : "text-foreground hover:bg-background",
                  )}
                >
                  {pad2(h)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid min-w-0 gap-1">
          <span className="px-1 text-xs font-medium text-muted-foreground">
            Menit (00–59)
          </span>
          <div
            ref={minColRef}
            role="listbox"
            aria-label="Pilih menit (00 sampai 59)"
            className={cn(
              colHeight,
              "relative grid gap-0.5 overflow-y-auto overscroll-contain rounded-md border border-border bg-muted/30 p-1",
            )}
          >
            {ALL_MINUTES.map((m) => {
              const disabledM = isMinuteDisabled(hh, m);
              const active = hasValue && mm === m && !disabledM;
              return (
                <button
                  key={m}
                  type="button"
                  role="option"
                  aria-selected={active}
                  disabled={disabledM}
                  data-minute={m}
                  onClick={() => onSelect(hh === 24 ? 23 : hh, m)}
                  className={cn(
                    rowSize,
                    "w-full cursor-pointer rounded-md text-center font-medium tabular transition-colors active:duration-0 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-transparent disabled:text-muted-foreground disabled:line-through",
                    active
                      ? "bg-primary text-primary-foreground hover:bg-tint-pressed active:bg-tint-active disabled:bg-muted"
                      : "text-foreground hover:bg-background",
                  )}
                >
                  {pad2(m)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Footer: Sekarang (GMT+7) · Hapus · Selesai */}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        {onNow ? (
          <button
            type="button"
            disabled={nowDisabled}
            onClick={onNow}
            className="inline-flex min-h-8 cursor-pointer items-center rounded-md px-2 text-xs font-medium text-primary transition-colors hover:bg-accent disabled:pointer-events-none disabled:text-muted-foreground"
          >
            Sekarang
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-1.5">
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              className="inline-flex min-h-8 cursor-pointer items-center rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent active:bg-pressed hover:text-foreground"
            >
              Hapus
            </button>
          )}
          {onDone && (
            <button
              type="button"
              onClick={onDone}
              className="inline-flex min-h-8 cursor-pointer items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-tint-pressed"
            >
              Selesai
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. FormDateTimePicker — Indonesian 24h WIB Date & Time Picker
// ---------------------------------------------------------------------------
export type FormDateTimePickerProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (isoDateTime: string) => void;
  min?: string;
  max?: string;
  step?: number;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  sheetTitle?: string;
  className?: string;
  wrapperClassName?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
};

export function FormDateTimePicker({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  step,
  required = false,
  disabled = false,
  placeholder = "Pilih tanggal & waktu",
  sheetTitle,
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: FormDateTimePickerProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);

  const withSeconds = step === 1;
  const isControlled = value !== undefined;
  const initialIso = parseIsoDateTime(defaultValue) ? defaultValue! : "";
  const [internalIso, setInternalIso] = React.useState(initialIso);
  const resolvedIso = isControlled ? value : internalIso;

  const todayIso = React.useMemo(() => todayJakartaIso(), []);
  const parsed = parseIsoDateTime(resolvedIso);
  const seedDate = parseIsoDate(parsed?.date) ?? parseIsoDate(todayIso) ?? { y: 2026, m: 11, d: 1 };
  const [viewY, setViewY] = React.useState(seedDate.y);
  const [viewM, setViewM] = React.useState(seedDate.m);

  const timeParts = parseIsoTime(parsed?.time) ?? { hh: 9, mm: 0, ss: 0, hasSec: withSeconds };

  const commit = React.useCallback(
    (next: string) => {
      if (!isControlled) setInternalIso(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  const typed = useTypedText({
    parse: parseUserDateTimeInput,
    commit,
    filled: parsed !== null,
    required,
    disabled,
    says: { unreadable: "Tanggal dan jam tidak terbaca. Contoh: 23/12/2026 10.00.", missing: "Pilih tanggal dan waktu terlebih dahulu." },
  });
  const isInvalid = typed.invalid || isWrong(ariaInvalid);
  const { inputRef } = typed;

  const openPicker = (nextOpen: boolean) => {
    if (nextOpen) {
      const p = parseIsoDate(parsed?.date) ?? parseIsoDate(todayIso);
      if (p) {
        setViewY(p.y);
        setViewM(p.m);
      }
      if (isMobile && !sheetTitle) setAutoTitle(resolveLabelForInput(inputRef.current));
    }
    setOpen(nextOpen);
  };

  const setDatePart = (isoDate: string) => {
    const tStr = parsed?.time ?? nowJakartaTime(withSeconds);
    typed.pick(`${isoDate}T${tStr}`);
  };

  const setTimeParts = (hh: number, mm: number, ss = timeParts.ss) => {
    const dStr = parsed?.date ?? todayIso;
    const tStr = withSeconds ? `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}` : `${pad2(hh)}:${pad2(mm)}`;
    typed.pick(`${dStr}T${tStr}`);
  };

  const minDate = min ? min.slice(0, 10) : undefined;
  const maxDate = max ? max.slice(0, 10) : undefined;

  const pickerBody = (
    <div className={cn("grid gap-3", !isMobile && "grid-cols-[17.5rem_13.5rem] items-start pointer-coarse:grid-cols-[21rem_13.5rem]")}>
      <CalendarPanel
        viewY={viewY}
        viewM={viewM}
        onViewChange={(y, m) => {
          setViewY(y);
          setViewM(m);
        }}
        selected={parsed?.date}
        todayIso={todayIso}
        min={minDate}
        max={maxDate}
        touchLarge={isMobile}
        showClear={!required && Boolean(resolvedIso)}
        onSelectDate={setDatePart}
        onClear={() => {
          typed.pick("");
          setOpen(false);
        }}
      />
      <div className={cn("border-t border-border pt-2.5", !isMobile && "border-t-0 border-l pt-0 pl-3")}>
        <TimeColumnsPanel
          hh={timeParts.hh}
          mm={timeParts.mm}
          hasValue={Boolean(parsed?.time)}
          touchLarge={isMobile}
          compactHeight={!isMobile}
          onSelect={(h, m) => setTimeParts(h, m)}
          onNow={() => {
            const nowD = todayJakartaIso();
            const nowT = nowJakartaTime(withSeconds);
            typed.pick(`${nowD}T${nowT}`);
            const p = parseIsoDate(nowD);
            if (p) {
              setViewY(p.y);
              setViewM(p.m);
            }
          }}
          onDone={() => setOpen(false)}
        />
      </div>
    </div>
  );

  const controlField = (
    <span
      className={cn(
        FRAME,
        disabled && "pointer-events-none bg-muted shadow-none",
        isInvalid ? FRAME_INVALID : FRAME_VALID,
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "text"}
        autoComplete="off"
        value={typed.text ?? formatDateTimeId(resolvedIso)}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={typed.describedBy(ariaDescribedBy)}
        aria-required={required || undefined}
        aria-invalid={isInvalid || undefined}
        data-slot="datetime-input"
        data-iso={resolvedIso}
        onChange={(e) => typed.onType(e.target.value)}
        onBlur={typed.onBlur}
        onClick={() => !disabled && openPicker(true)}
        className="self-stretch w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none disabled:text-muted-foreground focus-visible:border-transparent focus-visible:shadow-none"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openPicker(!open);
          if (e.detail === 0 && !open) intoCalendar(parsed?.date ?? todayIso);
        }}
        className={cn(FRAME_BUTTON, "self-stretch min-w-[var(--target)]")}
      >
        <CalendarIcon aria-hidden="true" className="size-4" />
        <span className="sr-only">Pilih tanggal dan waktu</span>
      </button>
    </span>
  );

  const titleText = sheetTitle ?? autoTitle ?? placeholder;

  return (
    <span data-slot="form-datetime-wrapper" className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}>
      {name && <input type="hidden" name={name} value={resolvedIso} disabled={disabled} />}
      <Popover open={open && !isMobile} onOpenChange={openPicker}>
        <PopoverAnchor asChild>{controlField}</PopoverAnchor>
        <PopoverContent
          align="start"
          onClick={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={typed.backIfLost}
          onInteractOutside={(e) => {
            if (inputRef.current && e.target instanceof Node && inputRef.current.closest("[data-slot='form-datetime-wrapper']")?.contains(e.target)) {
              e.preventDefault();
            }
          }}
          className="w-[min(33rem,calc(100vw-1.5rem))] p-3 pointer-coarse:w-[min(37rem,calc(100vw-1.5rem))]"
        >
          {pickerBody}
        </PopoverContent>
      </Popover>
      {isMobile && (
        <PickerSheet
          slot="datetime-sheet"
          open={open}
          onOpenChange={openPicker}
          title={titleText}
          description="Pilih tanggal dan waktu dalam format 24 jam WIB."
          onCloseAutoFocus={typed.backToField}
        >
          <div className="overflow-y-auto p-[16px]">
            <div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px]">
              {pickerBody}
            </div>
          </div>
        </PickerSheet>
      )}
      {typed.note}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 5. FormTimePicker — Indonesian 24h GMT+7 (WIB) Time Dropdown Picker (HH:MM)
// ---------------------------------------------------------------------------
export type FormTimePickerProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (hhmm: string) => void;
  min?: string;
  max?: string;
  allowMidnightEnd?: boolean;
  compact?: boolean;
  tzLabel?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  sheetTitle?: string;
  className?: string;
  wrapperClassName?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
};

export function FormTimePicker({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  allowMidnightEnd = false,
  compact = false,
  tzLabel = "WIB · GMT+7",
  required = false,
  disabled = false,
  placeholder = "09:00",
  sheetTitle,
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: FormTimePickerProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);

  const parseOpts = React.useMemo(() => ({ allowMidnightEnd }), [allowMidnightEnd]);
  const isControlled = value !== undefined;
  const initialVal = parseIsoTime(defaultValue, parseOpts) ? defaultValue!.trim().slice(0, 5) : "";
  // null follows the current defaultValue, as a native field follows its default until the user changes it; a form reset returns
  // to null. React resets a form after every action in the commit that carries the refreshed defaults, before this component's
  // reset listener is re-subscribed, so a reset to a captured default would show the previous stored value (HYG-AUDIT-87, the
  // FormSelect rule of HYG-AUDIT-86).
  const [internalVal, setInternalVal] = React.useState<string | null>(null);
  const resolvedVal = isControlled ? value : (internalVal ?? initialVal);

  const cur = parseIsoTime(resolvedVal, parseOpts) ?? { hh: 9, mm: 0, ss: 0, hasSec: false };

  const commit = React.useCallback(
    (hhmm: string) => {
      if (!isControlled) setInternalVal(hhmm);
      onValueChange?.(hhmm);
    },
    [isControlled, onValueChange],
  );

  const typed = useTypedText({
    parse: (raw) => parseUserTimeInput(raw, parseOpts),
    commit,
    filled: Boolean(resolvedVal),
    disabled,
    says: { unreadable: "Jam tidak terbaca. Contoh: 10.00." },
    onBack: () => { if (!isControlled) setInternalVal(null); },
  });
  const isInvalid = typed.invalid || isWrong(ariaInvalid);
  const { inputRef } = typed;

  const timePanel = (
    <TimeColumnsPanel
      hh={cur.hh}
      mm={cur.mm}
      hasValue={Boolean(resolvedVal)}
      min={min}
      max={max}
      allowMidnightEnd={allowMidnightEnd}
      tzLabel={tzLabel}
      touchLarge={isMobile}
      onSelect={(h, m) => {
        typed.pick(`${pad2(h)}:${pad2(m)}`);
      }}
      onNow={() => {
        typed.pick(nowJakartaTime(false));
        setOpen(false);
      }}
      onClear={
        !required && Boolean(resolvedVal)
          ? () => {
              typed.pick("");
              setOpen(false);
            }
          : undefined
      }
      onDone={() => setOpen(false)}
    />
  );

  const controlField = (
    <span
      className={cn(
        FRAME,
        disabled && "pointer-events-none bg-muted shadow-none",
        isInvalid ? FRAME_INVALID : FRAME_VALID,
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "numeric"}
        autoComplete="off"
        value={typed.text ?? resolvedVal}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={typed.describedBy(ariaDescribedBy)}
        aria-required={required || undefined}
        aria-invalid={isInvalid || undefined}
        data-slot="time-input"
        data-iso={resolvedVal}
        onChange={(e) => typed.onType(sanitizeTimeDraft(e.target.value))}
        onBlur={typed.onBlur}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === "Escape" && open) {
            setOpen(false);
          }
        }}
        onClick={() => {
          if (!disabled) {
            if (isMobile && !sheetTitle) setAutoTitle(resolveLabelForInput(inputRef.current));
            setOpen(true);
          }
        }}
        className={cn(
          "self-stretch w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none disabled:text-muted-foreground focus-visible:border-transparent focus-visible:shadow-none",
          compact && !isMobile ? "pr-0.5 pl-2" : "pr-1 pl-3",
        )}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isMobile && !sheetTitle) setAutoTitle(resolveLabelForInput(inputRef.current));
          setOpen(!open);
        }}
        className={cn(
          FRAME_BUTTON,
          "self-stretch",
          compact && !isMobile ? "w-7" : "min-w-[var(--target)]",
        )}
      >
        <ClockIcon aria-hidden="true" className={cn(compact && !isMobile ? "size-3.5" : "size-4")} />
        <span className="sr-only">{ariaLabel ? `Pilih ${ariaLabel}` : "Pilih jam"}</span>
      </button>
    </span>
  );

  const titleText = sheetTitle ?? autoTitle ?? "Pilih jam (WIB · GMT+7)";

  return (
    <span data-slot="form-time-wrapper" className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}>
      {name && <input type="hidden" name={name} value={resolvedVal} disabled={disabled} />}
      <Popover open={open && !isMobile} onOpenChange={setOpen}>
        <PopoverAnchor asChild>{controlField}</PopoverAnchor>
        <PopoverContent
          align="start"
          onClick={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={typed.backIfLost}
          onInteractOutside={(e) => {
            if (inputRef.current && e.target instanceof Node && inputRef.current.closest("[data-slot='form-time-wrapper']")?.contains(e.target)) {
              e.preventDefault();
            }
          }}
          className="w-[17rem] p-3"
        >
          {timePanel}
        </PopoverContent>
      </Popover>
      {isMobile && (
        <PickerSheet
          slot="time-sheet"
          open={open}
          onOpenChange={setOpen}
          title={titleText}
          description="Pilih jam (00 sampai 23) dan menit (00 sampai 59) dalam format 24 jam WIB GMT+7."
          onCloseAutoFocus={typed.backToField}
        >
          <div className="p-4">
            <div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px]">
              {timePanel}
            </div>
          </div>
        </PickerSheet>
      )}
      {typed.note}
    </span>
  );
}
