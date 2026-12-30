"use client";
import * as React from "react";
import { cn } from "cn";
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { PickerSheet } from "./picker-sheet";
import { Popover, PopoverAnchor, PopoverContent } from "./popover";
import { CHECK_FIELDS } from "./field-check";
import { onFormReset } from "./form-reset";
import { useIsPhone } from "./use-mobile";

// Deterministic Indonesian calendar labels (SSR/client identical — zero ICU hydration drift).
// The frame around a typed field and its picker button. One ring, on what has the keyboard: the frame while the text is typed in,
// the button (inset, so it stays inside the frame) while the button has focus. Hover never repaints a focused or invalid frame.
export const FRAME =
  "relative flex min-h-[var(--target)] w-full min-w-0 items-center rounded-md border bg-background shadow-xs transition-[border-color,box-shadow] has-[input:focus-visible]:ring-3";
export const FRAME_VALID =
  "border-input not-has-[input:focus-visible]:hover:border-input-hover has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-ring/25";
export const FRAME_INVALID = "border-destructive has-[input:focus-visible]:ring-destructive/25";
export const FRAME_BUTTON =
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground active:bg-pressed active:text-foreground active:duration-0 focus-visible:-outline-offset-3!";

export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"] as const;
export const MONTHS_FULL = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
] as const;
const WEEKDAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"] as const;

export type IsoParts = { y: number; m: number; d: number };

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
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

export function formatDateId(iso: string | null | undefined): string {
  const p = parseIsoDate(iso);
  if (!p) return "";
  return `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y}`;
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

export const isWrong = (v?: boolean | "true" | "false") => v === true || v === "true";
function isDateDisabled(iso: string, min?: string, max?: string): boolean {
  if (min && iso < min) return true;
  if (max && iso > max) return true;
  return false;
}

export function isMonthDisabled(isoMonth: string, min?: string, max?: string): boolean {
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

export function resolveLabelForInput(el: HTMLElement | null): string | null {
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
export function useTypedText({ parse, commit, filled, required = false, disabled, says, onBack, validateWith }: {
  validateWith?: string;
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
  const check = React.useEffectEvent(() => { if (!disabled && (unreadable || (required && !filled))) setProblem(unreadable ? "unreadable" : "missing"); });
  React.useEffect(() => {
    const form = validateWith ? document.forms.namedItem(validateWith) : inputRef.current?.closest("form");
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => stop(e);
    const onCheck = () => check();
    const offReset = onFormReset(form, () => back());
    form.addEventListener("submit", onSubmit, true);
    form.addEventListener(CHECK_FIELDS, onCheck);
    return () => {
      offReset();
      form.removeEventListener("submit", onSubmit, true);
      form.removeEventListener(CHECK_FIELDS, onCheck);
    };
  }, [validateWith]);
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
/** A picker opened by key: once it is drawn, the first of `choices` (selectors) that is there takes the focus, and the arrow keys go on from it. */
export const intoPanel = (...choices: string[]) => setTimeout(() => {
  const box = document.querySelector('[data-slot="popover-content"][data-state="open"]');
  for (const c of choices) {
    const el = box?.querySelector<HTMLElement>(`${c}:not(:disabled)`);
    if (el) return el.focus({ preventScroll: true });
  }
}, 50);
// The chosen day, or today; the chosen year where the years come first; else the first day that can be chosen.
export const intoCalendar = (iso: string) => intoPanel(`[data-date="${iso}"]`, '[data-year][aria-pressed="true"]', "[data-date]");
/** Arrow keys inside a grid of buttons (years, months, hours): one step, or one row of `columns`. A button that is off is passed over. */
export function stepFocus(e: React.KeyboardEvent<HTMLElement>, columns: number) {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key];
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  let at = all.indexOf(e.target as HTMLButtonElement);
  if (!step || at < 0) return;
  e.preventDefault();
  do at += step; while (all[at]?.disabled);
  all[at]?.focus();
}
/** Where an empty picker opens: today, or the nearest day (month) that can be chosen. */
export const nearest = (today: string, min?: string, max?: string) => (min && today < min ? min : max && today > max ? max : today);

// ---------------------------------------------------------------------------
// Shared Calendar Grid (Apple iOS / macOS inline Month-Year switcher + 7-col)
// ---------------------------------------------------------------------------
/** A step arrow with nothing further that way (aria-disabled). */
export const ARROW_OFF = "aria-disabled:cursor-default aria-disabled:bg-transparent aria-disabled:text-muted-foreground";
export function CalendarPanel({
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
  birth = false,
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
  /** A date of birth: an empty field starts with the year, and all years stand in one list that scrolls. */
  birth?: boolean;
}) {
  const [mode, setMode] = React.useState<"days" | "monthYear">(birth && !selected ? "monthYear" : "days");
  const cells = React.useMemo(() => buildMonthGrid(viewY, viewM), [viewY, viewM]);

  // Arrow keys go from day to day and from week to week, also over the edge of the month: the next month is drawn first.
  const days = React.useRef<HTMLDivElement>(null);
  const goTo = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (goTo.current) (dayIn(days.current, goTo.current) ?? days.current?.querySelector<HTMLElement>("[data-date]:not(:disabled)"))?.focus();
    goTo.current = null;
  }, [viewY, viewM, mode]);
  const years = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const [box, on] = [years.current, years.current?.querySelector<HTMLElement>('[aria-pressed="true"]')];
    if (birth && box && on) box.scrollTop = on.offsetTop - box.clientHeight / 2 + on.clientHeight / 2;
  }, [birth, mode]);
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

  const minY = min ? Number(min.slice(0, 4)) : birth ? 1900 : 1920;
  const maxY = max ? Number(max.slice(0, 4)) : 2040;
  const [yearPageStart, setYearPageStart] = React.useState(() => Math.floor(viewY / 12) * 12);
  // Tab moves between the lists, arrows within them (including the long list of birth years).
  const [focusYear, setFocusYear] = React.useState(viewY);
  const [focusMonth, setFocusMonth] = React.useState(viewM);
  const [focusDay, setFocusDay] = React.useState<string>();
  const firstYear = birth ? minY : Math.max(minY, yearPageStart);
  const lastYear = birth ? maxY : Math.min(maxY, yearPageStart + 11);
  const yearStop = Math.max(firstYear, Math.min(lastYear, focusYear));
  const monthStop = [focusMonth, viewM, ...MONTHS_SHORT.map((_, i) => i + 1)].find((m) => !isMonthDisabled(toIsoMonth(viewY, m), min, max));
  const available = cells.filter((c) => !isDateDisabled(c.iso, min, max));
  const dayStop = [focusDay, selected, rangeTo, rangeFrom, todayIso].find((iso) => available.some((c) => c.iso === iso))
    ?? available.find((c) => !c.outside)?.iso ?? available[0]?.iso;

  // An arrow at its end is off for the pointer and the ear but keeps the keyboard's place: `disabled` would drop the focus out of the calendar.
  const atStart = mode === "days" ? !!min && toIsoMonth(viewY, viewM) <= min.slice(0, 7) : firstYear <= minY;
  const atEnd = mode === "days" ? !!max && toIsoMonth(viewY, viewM) >= max.slice(0, 7) : lastYear >= maxY;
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
          onClick={() => (atStart ? undefined : mode === "days" ? prevMonth() : setYearPageStart((y) => Math.max(minY, y - 12)))}
          aria-disabled={atStart || undefined}
          aria-label={mode === "days" ? "Bulan sebelumnya" : "12 tahun sebelumnya"}
          className={cn(
            touchLarge ? "size-[44px]" : "size-8",
            birth && mode === "monthYear" && "invisible",
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring outline-none",
            ARROW_OFF,
          )}
        >
          <ChevronLeftIcon aria-hidden="true" className="size-4" />
        </button>

        <button
          type="button"
          aria-expanded={mode === "monthYear"}
          onClick={() => {
            setMode((m) => {
              const next = m === "days" ? "monthYear" : "days";
              if (next === "monthYear") setYearPageStart(Math.floor(viewY / 12) * 12);
              return next;
            });
          }}
          className={cn(
            touchLarge ? "min-h-11 min-w-0 px-1 text-base [overflow-wrap:anywhere]" : "min-h-8 px-2.5 text-sm",
            "inline-flex cursor-pointer items-center gap-1 rounded-md font-medium text-foreground transition-colors hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring outline-none",
          )}
        >
          <span aria-live="polite" aria-atomic="true">{`${MONTHS_FULL[viewM - 1]} ${viewY}`}</span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", mode === "monthYear" && "rotate-180")}
          />
        </button>

        <button
          type="button"
          onClick={() => (atEnd ? undefined : mode === "days" ? nextMonth() : setYearPageStart((y) => Math.min(maxY - 11, y + 12)))}
          aria-disabled={atEnd || undefined}
          aria-label={mode === "days" ? "Bulan berikutnya" : "12 tahun berikutnya"}
          className={cn(
            touchLarge ? "size-[44px]" : "size-8",
            birth && mode === "monthYear" && "invisible",
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring outline-none",
            ARROW_OFF,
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
            <div ref={years} onKeyDown={(e) => stepFocus(e, 4)} className={cn("grid grid-cols-4 gap-1", birth && cn(touchLarge ? "max-h-60" : "max-h-48", "relative overflow-y-auto overscroll-contain rounded-md border border-border p-1"))}>
              {(birth ? Array.from({ length: maxY - minY + 1 }, (_, i) => minY + i) : Array.from({ length: 12 }, (_, i) => yearPageStart + i)).map((yr) => {
                const disabledYr = yr < minY || yr > maxY;
                const active = yr === viewY;
                return (
                  <button
                    key={yr}
                    type="button"
                    data-year={yr}
                    tabIndex={yr === yearStop ? 0 : -1}
                    onFocus={() => setFocusYear(yr)}
                    aria-pressed={active}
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
            <div onKeyDown={(e) => stepFocus(e, 4)} className="grid grid-cols-4 gap-1">
              {MONTHS_SHORT.map((lbl, idx) => {
                const mNum = idx + 1;
                const disabledMo = isMonthDisabled(toIsoMonth(viewY, mNum), min, max);
                const active = mNum === viewM;
                return (
                  <button
                    key={lbl}
                    type="button"
                    disabled={disabledMo}
                    tabIndex={mNum === monthStop ? 0 : -1}
                    onFocus={() => setFocusMonth(mNum)}
                    aria-label={MONTHS_FULL[idx]}
                    aria-pressed={active}
                    onClick={() => {
                      goTo.current = selected?.startsWith(toIsoMonth(viewY, mNum)) ? selected : toIsoDate(viewY, mNum, 1); // this button goes away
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
          <div ref={days} onKeyDown={onDayKey} className="grid grid-cols-7 gap-y-0.5" role="group" aria-label={`${MONTHS_FULL[viewM - 1]} ${viewY}`}>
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
                    // flex button shrank to 43.4 px wide (HYG-AUDIT-61). Under 366 px the sheet and its card give up side
                    // padding instead (360 px: 47.1 px). lazy: under 338 px a day is still narrower than 44.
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
                    tabIndex={c.iso === dayStop ? 0 : -1}
                    onFocus={() => setFocusDay(c.iso)}
                    aria-label={formatDateId(c.iso)}
                    aria-current={isToday ? "date" : undefined}
                    aria-pressed={isEndpoint}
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
  /** Check a slot filter outside the booking form without making Enter in the filter submit the booking. */
  validateWith?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (iso: string) => void;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  /** A date of birth: the calendar starts with the year and offers no day after today. */
  birth?: boolean;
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
  validateWith,
  name,
  value,
  defaultValue,
  onValueChange,
  onChange,
  min,
  max: latest,
  birth = false,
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
  const isMobile = useIsPhone();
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
  const max = latest ?? (birth ? todayIso : undefined);
  const startIso = parseIsoDate(resolvedIso) ? resolvedIso : nearest(todayIso, min, max);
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
    validateWith,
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
        const p = parseIsoDate(startIso);
        if (p) {
          setViewY(birth && !resolvedIso ? p.y - 30 : p.y); // the list of years opens in the middle of the usual ages
          setViewM(p.m);
        }
        if (isMobile && !sheetTitle) {
          setAutoTitle(resolveLabelForInput(inputRef.current));
        }
      }
      setOpen(nextOpen);
    },
    [resolvedIso, startIso, birth, isMobile, sheetTitle, inputRef],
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
            if (open) intoCalendar(startIso);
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
          if (e.detail === 0 && !open) intoCalendar(startIso);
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
      birth={birth}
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
          <div className="overflow-y-auto p-[16px] max-[365px]:px-[8px]">
            <div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px] max-[365px]:px-[6px]">
              {calendarNode}
            </div>
          </div>
        </PickerSheet>
      )}
      {typed.note}
    </span>
  );
}
