"use client";

import * as React from "react";
import { cn } from "cn";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  CalendarIcon,
  CalendarRangeIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
} from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./popover";
import { useIsMobile } from "./use-mobile";

// Deterministic Indonesian calendar labels (SSR/client identical — zero ICU hydration drift).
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

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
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

  // "30 Nov 2026, 14:30" or "30/11/2026 14:30(:00)"
  const split = /^(.+?)[,\s]+(\d{2}:\d{2}(?::\d{2})?)$/.exec(s);
  if (split) {
    const d = parseUserDateInput(split[1]);
    const t = parseIsoTime(split[2]);
    if (d && t) return `${d}T${split[2]}`;
  }
  return null;
}

export function parseUserTimeInput(raw: string, opts?: TimeParseOptions): string | null {
  const s = raw.trim();
  if (!s) return "";
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(s);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (opts?.allowMidnightEnd && hh === 24 && mm === 0) return "24:00";
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function sanitizeTimeDraft(raw: string): string {
  return raw.replace(/[^0-9:.]+/g, "").slice(0, 5);
}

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
    <div className="grid min-w-0 gap-2.5 select-none">
      {/* Header: <  [November 2026 ▾]  > */}
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => (mode === "days" ? prevMonth() : setYearPageStart((y) => Math.max(minY, y - 12)))}
          aria-label={mode === "days" ? "Bulan sebelumnya" : "12 tahun sebelumnya"}
          className={cn(
            touchLarge ? "size-11" : "size-8",
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring outline-none",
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
            "inline-flex cursor-pointer items-center gap-1 rounded-lg font-semibold text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring outline-none",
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
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring outline-none",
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
                      "cursor-pointer rounded-lg font-medium tabular transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
                      active
                        ? "bg-primary font-semibold text-primary-foreground shadow-xs"
                        : "text-foreground hover:bg-muted",
                    )}
                  >
                    {yr}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Month quick-pick grid */}
          <div className="grid gap-1.5 border-t border-border/70 pt-2.5">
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
                      "cursor-pointer rounded-lg font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
                      active
                        ? "bg-accent font-semibold text-accent-foreground ring-1 ring-primary/30"
                        : "text-foreground hover:bg-muted",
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
          <div className="grid grid-cols-7 gap-y-0.5" role="grid" aria-label={`${MONTHS_FULL[viewM - 1]} ${viewY}`}>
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
                    inRange && "bg-accent/75",
                    isRangeStart && hi && lo !== hi && "rounded-l-lg bg-accent/75",
                    isRangeEnd && lo && lo !== hi && "rounded-r-lg bg-accent/75",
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
                      touchLarge ? "size-11 text-base" : "size-9 text-sm pointer-coarse:size-11",
                      "inline-flex cursor-pointer items-center justify-center rounded-lg font-normal tabular transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30",
                      isEndpoint
                        ? "bg-primary font-semibold text-primary-foreground shadow-xs"
                        : inRange
                          ? "font-medium text-accent-foreground hover:bg-accent"
                          : c.outside
                            ? "text-muted-foreground/60 hover:bg-muted"
                            : "text-foreground hover:bg-muted",
                      isToday && !isEndpoint && "font-semibold ring-1 ring-inset ring-primary/50 text-primary",
                    )}
                  >
                    {c.day}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Footer shortcuts */}
          <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
            <button
              type="button"
              disabled={todayDisabled}
              onClick={() => {
                const p = parseIsoDate(todayIso);
                if (p) onViewChange(p.y, p.m);
                onSelectDate(todayIso);
              }}
              className={cn("inline-flex cursor-pointer", touchLarge ? "min-h-11" : "min-h-8", "items-center rounded-lg px-2.5 text-xs font-semibold text-primary transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40")}
            >
              Hari ini
            </button>
            {showClear && onClear && (
              <button
                type="button"
                onClick={onClear}
                className={cn("inline-flex cursor-pointer", touchLarge ? "min-h-11" : "min-h-8", "items-center rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground")}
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
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);
  const [requiredInvalid, setRequiredInvalid] = React.useState(false);

  const isControlled = value !== undefined;
  const initialIso = parseIsoDate(defaultValue) ? defaultValue! : "";
  // null follows the current defaultValue, as a native field follows its default until the user changes it; a form reset returns
  // to null. React resets a form after every action in the commit that carries the refreshed defaults, before this component's
  // reset listener is re-subscribed, so a reset to a captured default would show the previous stored value (HYG-AUDIT-87, the
  // FormSelect rule of HYG-AUDIT-86).
  const [internalIso, setInternalIso] = React.useState<string | null>(null);
  const resolvedIso = isControlled ? (parseIsoDate(value) ? value : value === "" ? "" : value) : (internalIso ?? initialIso);

  const [draftText, setDraftText] = React.useState<string | null>(null);
  const displayText = draftText !== null ? draftText : formatDateId(resolvedIso);

  const todayIso = React.useMemo(() => todayJakartaIso(), []);
  const seedParts = parseIsoDate(resolvedIso) ?? parseIsoDate(max) ?? parseIsoDate(min) ?? parseIsoDate(todayIso) ?? { y: 2026, m: 1, d: 1 };
  const [viewY, setViewY] = React.useState(seedParts.y);
  const [viewM, setViewM] = React.useState(seedParts.m);

  const commitIso = React.useCallback(
    (nextIso: string) => {
      if (!isControlled) setInternalIso(nextIso);
      setRequiredInvalid(false);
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

  React.useEffect(() => {
    const form = inputRef.current?.closest("form");
    if (!form) return;
    const onReset = () => {
      if (!isControlled) setInternalIso(null);
      setDraftText(null);
      setRequiredInvalid(false);
    };
    const onSubmit = (e: SubmitEvent) => {
      if (required && !disabled && !parseIsoDate(resolvedIso)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRequiredInvalid(true);
        inputRef.current?.focus();
      }
    };
    form.addEventListener("reset", onReset);
    form.addEventListener("submit", onSubmit, true);
    return () => {
      form.removeEventListener("reset", onReset);
      form.removeEventListener("submit", onSubmit, true);
    };
  }, [isControlled, required, disabled, resolvedIso]);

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
    [resolvedIso, todayIso, isMobile, sheetTitle],
  );

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraftText(raw);
    const parsed = parseUserDateInput(raw);
    if (parsed !== null) {
      commitIso(parsed);
      const p = parseIsoDate(parsed);
      if (p) {
        setViewY(p.y);
        setViewM(p.m);
      }
    }
  };

  const handleTextBlur = () => {
    if (draftText !== null) {
      const parsed = parseUserDateInput(draftText);
      if (parsed !== null) commitIso(parsed);
      setDraftText(null);
    }
  };

  const isInvalid = Boolean(
    requiredInvalid || (ariaInvalid !== undefined && ariaInvalid !== false && ariaInvalid !== "false"),
  );

  // The wrapper's min-height (border-box) is the field's height; the input and the calendar button stretch to it instead of adding
  // their own, so the field is exactly as tall as a select beside it, not 2 px taller from the border (same in the month and
  // date-time pickers below).
  const controlField = (
    <span
      className={cn(
        "relative flex min-h-[var(--target)] w-full min-w-0 items-center rounded-lg border border-input bg-background shadow-xs transition-[border-color,box-shadow] hover:border-foreground/30 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/25",
        disabled && "pointer-events-none bg-muted opacity-60",
        isInvalid && "border-destructive ring-3 ring-destructive/20",
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "text"}
        autoComplete="off"
        value={displayText}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-required={required || undefined}
        aria-invalid={isInvalid || undefined}
        data-slot="date-input"
        data-iso={resolvedIso}
        onChange={handleTextChange}
        onBlur={handleTextBlur}
        onClick={() => !disabled && openPicker(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            openPicker(true);
          } else if (e.key === "Escape" && open) {
            setOpen(false);
          }
        }}
        className="self-stretch w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none focus-visible:border-transparent focus-visible:shadow-none"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openPicker(!open);
        }}
        className="inline-flex self-stretch min-w-[var(--target)] shrink-0 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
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
        commitIso(iso);
        setDraftText(null);
        setOpen(false);
      }}
      onClear={() => {
        commitIso("");
        setDraftText(null);
        setOpen(false);
      }}
    />
  );

  const titleText = sheetTitle ?? autoTitle ?? placeholder;

  return (
    <span data-slot="form-date-wrapper" className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}>
      {name && <input type="hidden" name={name} value={resolvedIso} disabled={disabled} />}
      {isMobile ? (
        <>
          {controlField}
          <DialogPrimitive.Root open={open} onOpenChange={openPicker}>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 transition-opacity" />
              <DialogPrimitive.Content
                data-slot="date-sheet"
                onClick={(e) => e.stopPropagation()}
                className="fixed inset-x-0 bottom-0 z-50 flex max-h-[86dvh] flex-col rounded-t-[var(--radius-sheet)] bg-[var(--bg-grouped)] text-foreground shadow-xl ring-1 ring-black/[0.08] outline-none pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto mt-2.5 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)]"
                />
                <div className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-2.5">
                  <DialogPrimitive.Title className="truncate text-base font-semibold text-foreground">
                    {titleText}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="sr-only">
                    Pilih tanggal pada kalender.
                  </DialogPrimitive.Description>
                  <DialogPrimitive.Close
                    type="button"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary hover:bg-accent outline-none"
                  >
                    Tutup
                  </DialogPrimitive.Close>
                </div>
                <div className="overflow-y-auto p-4">
                  <div className="rounded-[var(--radius-group)] border border-border/70 bg-card p-3 shadow-xs">
                    {calendarNode}
                  </div>
                </div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
        </>
      ) : (
        <Popover open={open} onOpenChange={openPicker}>
          <PopoverAnchor asChild>{controlField}</PopoverAnchor>
          <PopoverContent
            align="start"
            onClick={(e) => e.stopPropagation()}
            onOpenAutoFocus={(e) => e.preventDefault()}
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
      )}
      {requiredInvalid && (
        <span role="alert" className="block text-xs text-destructive">
          Pilih tanggal terlebih dahulu.
        </span>
      )}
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
        "flex min-h-[var(--target)] w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 py-1.5 text-left text-[length:var(--control-text)] leading-5 text-foreground shadow-xs transition-[border-color,box-shadow] outline-none select-none hover:border-foreground/30 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:bg-muted disabled:opacity-60",
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <CalendarRangeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate tabular">{labelText}</span>
      </span>
      <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const rangeBadge = (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/70 px-2.5 py-1.5 text-xs">
      <span className={cn("tabular", !pickingEnd ? "font-semibold text-primary" : "text-muted-foreground")}>
        Dari: {formatDateId(from) || "—"}
      </span>
      <span className="text-muted-foreground">→</span>
      <span className={cn("tabular", pickingEnd ? "font-semibold text-primary" : "text-muted-foreground")}>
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
          <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 transition-opacity" />
              <DialogPrimitive.Content
                data-slot="date-range-sheet"
                onClick={(e) => e.stopPropagation()}
                onCloseAutoFocus={(e) => {
                  if (triggerRef.current?.isConnected) {
                    e.preventDefault();
                    triggerRef.current.focus();
                  }
                }}
                className="fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-[var(--radius-sheet)] bg-[var(--bg-grouped)] text-foreground shadow-xl ring-1 ring-black/[0.08] outline-none pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto mt-2.5 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)]"
                />
                <div className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-2.5">
                  <DialogPrimitive.Title className="truncate text-base font-semibold text-foreground">
                    {sheetTitle}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="sr-only">
                    Pilih rentang tanggal awal dan akhir periode.
                  </DialogPrimitive.Description>
                  <DialogPrimitive.Close
                    type="button"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary hover:bg-accent outline-none"
                  >
                    Selesai
                  </DialogPrimitive.Close>
                </div>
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
                            "inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border px-3 text-xs font-medium transition-colors",
                            active
                              ? "border-primary/40 bg-accent font-semibold text-accent-foreground"
                              : "border-border bg-card text-foreground active:bg-muted",
                          )}
                        >
                          {pr.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid gap-2.5 rounded-[var(--radius-group)] border border-border/70 bg-card p-3 shadow-xs">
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
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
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
              <div className="grid content-start gap-1 border-b border-border/70 p-2 sm:w-40 sm:border-r sm:border-b-0">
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
                        "flex min-h-[32px] w-full cursor-pointer items-center rounded-lg px-2.5 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "bg-accent font-semibold text-accent-foreground"
                          : "text-foreground hover:bg-muted",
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
}: FormMonthPickerProps) {
  const isMobile = useIsMobile();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);
  const [requiredInvalid, setRequiredInvalid] = React.useState(false);

  const isControlled = value !== undefined;
  const initialIso = parseIsoMonth(defaultValue) ? defaultValue! : "";
  const [internalIso, setInternalIso] = React.useState(initialIso);
  const resolvedIso = isControlled ? value : internalIso;

  const [draftText, setDraftText] = React.useState<string | null>(null);
  const displayText = draftText !== null ? draftText : formatMonthId(resolvedIso);

  const thisMonthIso = React.useMemo(() => todayJakartaIso().slice(0, 7), []);
  const seed = parseIsoMonth(resolvedIso) ?? parseIsoMonth(max) ?? parseIsoMonth(thisMonthIso) ?? { y: 2026, m: 11 };
  const [viewY, setViewY] = React.useState(seed.y);

  const commitMonth = React.useCallback(
    (next: string) => {
      if (!isControlled) setInternalIso(next);
      setRequiredInvalid(false);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  React.useEffect(() => {
    const form = inputRef.current?.closest("form");
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => {
      if (required && !disabled && !parseIsoMonth(resolvedIso)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRequiredInvalid(true);
        inputRef.current?.focus();
      }
    };
    form.addEventListener("submit", onSubmit, true);
    return () => form.removeEventListener("submit", onSubmit, true);
  }, [required, disabled, resolvedIso]);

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
            "inline-flex cursor-pointer items-center justify-center rounded-lg text-foreground hover:bg-muted",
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
            "inline-flex cursor-pointer items-center justify-center rounded-lg text-foreground hover:bg-muted",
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
                commitMonth(iso);
                setDraftText(null);
                setOpen(false);
              }}
              className={cn(
                isMobile ? "min-h-11 text-base" : "min-h-9 text-sm",
                "cursor-pointer rounded-lg font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
                active
                  ? "bg-primary font-semibold text-primary-foreground shadow-xs"
                  : "text-foreground hover:bg-muted",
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
        "relative flex min-h-[var(--target)] w-full min-w-0 items-center rounded-lg border border-input bg-background shadow-xs transition-[border-color,box-shadow] hover:border-foreground/30 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/25",
        disabled && "pointer-events-none bg-muted opacity-60",
        requiredInvalid && "border-destructive ring-3 ring-destructive/20",
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "text"}
        autoComplete="off"
        value={displayText}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-required={required || undefined}
        aria-invalid={requiredInvalid || undefined}
        data-slot="month-input"
        data-iso={resolvedIso}
        onChange={(e) => {
          const raw = e.target.value;
          setDraftText(raw);
          const parsed = parseUserMonthInput(raw);
          if (parsed !== null) commitMonth(parsed);
        }}
        onBlur={() => {
          if (draftText !== null) {
            const parsed = parseUserMonthInput(draftText);
            if (parsed !== null) commitMonth(parsed);
            setDraftText(null);
          }
        }}
        onClick={() => !disabled && openPicker(true)}
        className="self-stretch w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none focus-visible:border-transparent focus-visible:shadow-none"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openPicker(!open);
        }}
        className="inline-flex self-stretch min-w-[var(--target)] shrink-0 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground outline-none"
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
      {isMobile ? (
        <>
          {controlField}
          <DialogPrimitive.Root open={open} onOpenChange={openPicker}>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 transition-opacity" />
              <DialogPrimitive.Content
                data-slot="month-sheet"
                onClick={(e) => e.stopPropagation()}
                className="fixed inset-x-0 bottom-0 z-50 flex flex-col rounded-t-[var(--radius-sheet)] bg-[var(--bg-grouped)] text-foreground shadow-xl ring-1 ring-black/[0.08] outline-none pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto mt-2.5 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)]"
                />
                <div className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-2.5">
                  <DialogPrimitive.Title className="truncate text-base font-semibold text-foreground">
                    {titleText}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="sr-only">
                    Pilih bulan dan tahun.
                  </DialogPrimitive.Description>
                  <DialogPrimitive.Close
                    type="button"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary hover:bg-accent outline-none"
                  >
                    Tutup
                  </DialogPrimitive.Close>
                </div>
                <div className="p-4">
                  <div className="rounded-[var(--radius-group)] border border-border/70 bg-card p-3 shadow-xs">
                    {monthGrid}
                  </div>
                </div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
        </>
      ) : (
        <Popover open={open} onOpenChange={openPicker}>
          <PopoverAnchor asChild>{controlField}</PopoverAnchor>
          <PopoverContent
            align="start"
            onClick={(e) => e.stopPropagation()}
            onOpenAutoFocus={(e) => e.preventDefault()}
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
      )}
      {requiredInvalid && (
        <span role="alert" className="block text-xs text-destructive">
          Pilih bulan terlebih dahulu.
        </span>
      )}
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
        <span className="inline-flex items-center rounded-md bg-accent px-2 py-0.5 text-xs font-semibold tracking-tight text-accent-foreground">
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
                "flex-1 cursor-pointer rounded-md border font-medium tabular transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
                active
                  ? "border-primary/40 bg-accent font-semibold text-accent-foreground"
                  : "border-border/80 bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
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
              "cursor-pointer rounded-md border font-medium tabular transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              hasValue && hh === 24
                ? "border-primary bg-primary font-semibold text-primary-foreground"
                : "border-border/80 bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            24:00
          </button>
        )}
      </div>

      {/* 2-Column 24-Hour (00–23) + Full Minute (00–59) Dropdown Lists */}
      <div className="grid grid-cols-2 gap-2">
        <div className="grid min-w-0 gap-1">
          <span className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Jam (24j)
          </span>
          <div
            ref={hourColRef}
            role="listbox"
            aria-label="Pilih jam (format 24 jam WIB)"
            className={cn(
              colHeight,
              "relative grid gap-0.5 overflow-y-auto overscroll-contain rounded-lg border border-border/80 bg-muted/30 p-1",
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
                    "w-full cursor-pointer rounded-md text-center font-medium tabular transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-primary font-semibold text-primary-foreground shadow-xs"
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
          <span className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Menit (00–59)
          </span>
          <div
            ref={minColRef}
            role="listbox"
            aria-label="Pilih menit (00 sampai 59)"
            className={cn(
              colHeight,
              "relative grid gap-0.5 overflow-y-auto overscroll-contain rounded-lg border border-border/80 bg-muted/30 p-1",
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
                    "w-full cursor-pointer rounded-md text-center font-medium tabular transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30",
                    active
                      ? "bg-primary font-semibold text-primary-foreground shadow-xs"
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
      <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
        {onNow ? (
          <button
            type="button"
            disabled={nowDisabled}
            onClick={onNow}
            className="inline-flex min-h-8 cursor-pointer items-center rounded-lg px-2 text-xs font-semibold text-primary transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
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
              className="inline-flex min-h-8 cursor-pointer items-center rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              Hapus
            </button>
          )}
          {onDone && (
            <button
              type="button"
              onClick={onDone}
              className="inline-flex min-h-8 cursor-pointer items-center rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition-colors hover:bg-tint-pressed"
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
}: FormDateTimePickerProps) {
  const isMobile = useIsMobile();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);
  const [requiredInvalid, setRequiredInvalid] = React.useState(false);

  const withSeconds = step === 1;
  const isControlled = value !== undefined;
  const initialIso = parseIsoDateTime(defaultValue) ? defaultValue! : "";
  const [internalIso, setInternalIso] = React.useState(initialIso);
  const resolvedIso = isControlled ? value : internalIso;

  const [draftText, setDraftText] = React.useState<string | null>(null);
  const displayText = draftText !== null ? draftText : formatDateTimeId(resolvedIso);

  const todayIso = React.useMemo(() => todayJakartaIso(), []);
  const parsed = parseIsoDateTime(resolvedIso);
  const seedDate = parseIsoDate(parsed?.date) ?? parseIsoDate(todayIso) ?? { y: 2026, m: 11, d: 1 };
  const [viewY, setViewY] = React.useState(seedDate.y);
  const [viewM, setViewM] = React.useState(seedDate.m);

  const timeParts = parseIsoTime(parsed?.time) ?? { hh: 9, mm: 0, ss: 0, hasSec: withSeconds };

  const commit = React.useCallback(
    (next: string) => {
      if (!isControlled) setInternalIso(next);
      setRequiredInvalid(false);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  React.useEffect(() => {
    const form = inputRef.current?.closest("form");
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => {
      if (required && !disabled && !parseIsoDateTime(resolvedIso)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setRequiredInvalid(true);
        inputRef.current?.focus();
      }
    };
    form.addEventListener("submit", onSubmit, true);
    return () => form.removeEventListener("submit", onSubmit, true);
  }, [required, disabled, resolvedIso]);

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
    commit(`${isoDate}T${tStr}`);
    setDraftText(null);
  };

  const setTimeParts = (hh: number, mm: number, ss = timeParts.ss) => {
    const dStr = parsed?.date ?? todayIso;
    const tStr = withSeconds ? `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}` : `${pad2(hh)}:${pad2(mm)}`;
    commit(`${dStr}T${tStr}`);
    setDraftText(null);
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
          commit("");
          setDraftText(null);
          setOpen(false);
        }}
      />
      <div className={cn("border-t border-border/70 pt-2.5", !isMobile && "border-t-0 border-l pt-0 pl-3")}>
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
            commit(`${nowD}T${nowT}`);
            setDraftText(null);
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
        "relative flex min-h-[var(--target)] w-full min-w-0 items-center rounded-lg border border-input bg-background shadow-xs transition-[border-color,box-shadow] hover:border-foreground/30 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/25",
        disabled && "pointer-events-none bg-muted opacity-60",
        requiredInvalid && "border-destructive ring-3 ring-destructive/20",
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "text"}
        autoComplete="off"
        value={displayText}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-required={required || undefined}
        aria-invalid={requiredInvalid || undefined}
        data-slot="datetime-input"
        data-iso={resolvedIso}
        onChange={(e) => {
          const raw = e.target.value;
          setDraftText(raw);
          const next = parseUserDateTimeInput(raw);
          if (next !== null) commit(next);
        }}
        onBlur={() => {
          if (draftText !== null) {
            const next = parseUserDateTimeInput(draftText);
            if (next !== null) commit(next);
            setDraftText(null);
          }
        }}
        onClick={() => !disabled && openPicker(true)}
        className="self-stretch w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none focus-visible:border-transparent focus-visible:shadow-none"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openPicker(!open);
        }}
        className="inline-flex self-stretch min-w-[var(--target)] shrink-0 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground outline-none"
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
      {isMobile ? (
        <>
          {controlField}
          <DialogPrimitive.Root open={open} onOpenChange={openPicker}>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 transition-opacity" />
              <DialogPrimitive.Content
                data-slot="datetime-sheet"
                onClick={(e) => e.stopPropagation()}
                className="fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-[var(--radius-sheet)] bg-[var(--bg-grouped)] text-foreground shadow-xl ring-1 ring-black/[0.08] outline-none pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto mt-2.5 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)]"
                />
                <div className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-2.5">
                  <DialogPrimitive.Title className="truncate text-base font-semibold text-foreground">
                    {titleText}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="sr-only">
                    Pilih tanggal dan waktu dalam format 24 jam WIB.
                  </DialogPrimitive.Description>
                  <DialogPrimitive.Close
                    type="button"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary hover:bg-accent outline-none"
                  >
                    Tutup
                  </DialogPrimitive.Close>
                </div>
                <div className="overflow-y-auto p-4">
                  <div className="rounded-[var(--radius-group)] border border-border/70 bg-card p-3 shadow-xs">
                    {pickerBody}
                  </div>
                </div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
        </>
      ) : (
        <Popover open={open} onOpenChange={openPicker}>
          <PopoverAnchor asChild>{controlField}</PopoverAnchor>
          <PopoverContent
            align="start"
            onClick={(e) => e.stopPropagation()}
            onOpenAutoFocus={(e) => e.preventDefault()}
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
      )}
      {requiredInvalid && (
        <span role="alert" className="block text-xs text-destructive">
          Pilih tanggal dan waktu terlebih dahulu.
        </span>
      )}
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
}: FormTimePickerProps) {
  const isMobile = useIsMobile();
  const inputRef = React.useRef<HTMLInputElement>(null);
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

  const [draftText, setDraftText] = React.useState<string | null>(null);
  const displayText = draftText !== null ? draftText : resolvedVal;

  const cur = parseIsoTime(resolvedVal, parseOpts) ?? { hh: 9, mm: 0, ss: 0, hasSec: false };

  const commit = React.useCallback(
    (hhmm: string) => {
      if (!isControlled) setInternalVal(hhmm);
      onValueChange?.(hhmm);
    },
    [isControlled, onValueChange],
  );

  React.useEffect(() => {
    const form = inputRef.current?.closest("form");
    if (!form) return;
    const onReset = () => {
      if (!isControlled) setInternalVal(null);
      setDraftText(null);
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [isControlled]);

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
        commit(`${pad2(h)}:${pad2(m)}`);
        setDraftText(null);
      }}
      onNow={() => {
        commit(nowJakartaTime(false));
        setDraftText(null);
        setOpen(false);
      }}
      onClear={
        !required && Boolean(resolvedVal)
          ? () => {
              commit("");
              setDraftText(null);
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
        "relative flex min-h-[var(--target)] w-full min-w-0 items-center rounded-lg border border-input bg-background shadow-xs transition-[border-color,box-shadow] hover:border-foreground/30 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/25",
        disabled && "pointer-events-none bg-muted opacity-60",
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode={isMobile ? "none" : "numeric"}
        autoComplete="off"
        value={displayText}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-required={required || undefined}
        data-slot="time-input"
        data-iso={resolvedVal}
        onChange={(e) => {
          const clean = sanitizeTimeDraft(e.target.value);
          setDraftText(clean);
          const next = parseUserTimeInput(clean, parseOpts);
          if (next !== null) commit(next);
        }}
        onBlur={() => {
          if (draftText !== null) {
            const next = parseUserTimeInput(draftText, parseOpts);
            if (next !== null) commit(next);
            setDraftText(null);
          }
        }}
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
          "min-h-[var(--target)] w-full min-w-0 flex-1 border-0 bg-transparent py-1.5 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none focus-visible:border-transparent focus-visible:shadow-none",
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
          "inline-flex min-h-[var(--target)] shrink-0 cursor-pointer items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:text-foreground outline-none",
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
      {isMobile ? (
        <>
          {controlField}
          <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 transition-opacity" />
              <DialogPrimitive.Content
                data-slot="time-sheet"
                onClick={(e) => e.stopPropagation()}
                className="fixed inset-x-0 bottom-0 z-50 flex flex-col rounded-t-[var(--radius-sheet)] bg-[var(--bg-grouped)] text-foreground shadow-xl ring-1 ring-black/[0.08] outline-none pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto mt-2.5 mb-1 h-[5px] w-9 shrink-0 rounded-full bg-[var(--label-3)]"
                />
                <div className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-2.5">
                  <DialogPrimitive.Title className="truncate text-base font-semibold text-foreground">
                    {titleText}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="sr-only">
                    Pilih jam (00 sampai 23) dan menit (00 sampai 59) dalam format 24 jam WIB GMT+7.
                  </DialogPrimitive.Description>
                  <DialogPrimitive.Close
                    type="button"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg px-2 text-sm font-semibold text-primary hover:bg-accent outline-none"
                  >
                    Tutup
                  </DialogPrimitive.Close>
                </div>
                <div className="p-4">
                  <div className="rounded-[var(--radius-group)] border border-border/70 bg-card p-3 shadow-xs">
                    {timePanel}
                  </div>
                </div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
        </>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverAnchor asChild>{controlField}</PopoverAnchor>
          <PopoverContent
            align="start"
            onClick={(e) => e.stopPropagation()}
            onOpenAutoFocus={(e) => e.preventDefault()}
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
      )}
    </span>
  );
}
