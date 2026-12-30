"use client";
// The time picker and the date-and-time picker: 24 hours, WIB. The frame, the calendar and the typed text are those of form-date.tsx.
import * as React from "react";
import { cn } from "cn";
import { CalendarIcon, ClockIcon } from "lucide-react";
import { PickerSheet } from "./picker-sheet";
import { Popover, PopoverAnchor, PopoverContent } from "./popover";
import { useIsPhone } from "./use-mobile";
import { CalendarPanel, FRAME, FRAME_BUTTON, FRAME_INVALID, FRAME_VALID, formatDateId, intoCalendar, intoPanel, isWrong, nearest, pad2, parseIsoDate, parseUserDateInput, resolveLabelForInput, stepFocus, todayJakartaIso, useTypedText } from "./form-date";

export function nowJakartaTime(withSeconds = false, timeZone = "Asia/Jakarta"): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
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

// ---------------------------------------------------------------------------
// Shared 24-Hour GMT+7 (WIB) Hour + Full Minute Dropdown Panel
// ---------------------------------------------------------------------------
const WIB = "WIB · GMT+7";
const ALL_MINUTES = Array.from({ length: 60 }, (_, i) => i);
const QUICK_MINUTES = [0, 15, 30, 45] as const;

function TimeColumnsPanel({
  hh,
  mm,
  hasValue,
  min,
  max,
  allowMidnightEnd = false,
  tzLabel = WIB,
  timeZone,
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
  timeZone?: string;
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

  const nowStr = React.useMemo(() => nowJakartaTime(false, timeZone), [timeZone]);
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

  // One stop for Tab in each list: the chosen row, or the first that can be chosen. Arrow keys go up and down, and across to the other list.
  const hourStop = hours.includes(hh) ? hh : hours[0];
  const minuteStop = isMinuteDisabled(hh, mm) ? ALL_MINUTES.find((m) => !isMinuteDisabled(hh, m)) : mm;
  const onListKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return stepFocus(e, 1);
    e.preventDefault();
    (e.key === "ArrowLeft" ? hourColRef : minColRef).current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  };

  const colHeight = compactHeight ? "max-h-40" : touchLarge ? "max-h-56" : "max-h-48";
  const rowSize = touchLarge ? "min-h-11 text-base" : "min-h-8 text-sm";
  const footSize = touchLarge ? "min-h-[44px]" : "min-h-8";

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
            aria-label={`Pilih jam (format 24 jam, ${tzLabel})`}
            onKeyDown={onListKey}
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
                  tabIndex={h === hourStop ? 0 : -1}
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
            onKeyDown={onListKey}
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
                  tabIndex={m === minuteStop ? 0 : -1}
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
            className={cn(footSize, "inline-flex cursor-pointer items-center rounded-md px-2 text-xs font-medium text-primary transition-colors hover:bg-accent disabled:pointer-events-none disabled:text-muted-foreground")}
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
              className={cn(footSize, "inline-flex cursor-pointer items-center rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent active:bg-pressed hover:text-foreground")}
            >
              Hapus
            </button>
          )}
          {onDone && (
            <button
              type="button"
              onClick={onDone}
              className={cn(footSize, "inline-flex cursor-pointer items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-tint-pressed")}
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
  const isMobile = useIsPhone();
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);

  const withSeconds = step === 1;
  const isControlled = value !== undefined;
  const initialIso = parseIsoDateTime(defaultValue) ? defaultValue! : "";
  // null follows the current defaultValue, and a form reset returns to null (the rule of FormDatePicker).
  const [internalIso, setInternalIso] = React.useState<string | null>(null);
  const resolvedIso = isControlled ? value : (internalIso ?? initialIso);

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
    onBack: () => { if (!isControlled) setInternalIso(null); },
  });
  const isInvalid = typed.invalid || isWrong(ariaInvalid);
  const { inputRef } = typed;

  const startDate = parsed?.date ?? nearest(todayIso, min?.slice(0, 10), max?.slice(0, 10));
  const openPicker = (nextOpen: boolean) => {
    if (nextOpen) {
      const p = parseIsoDate(startDate);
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
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (open) intoCalendar(startDate);
            else openPicker(true);
          } else if (e.key === "Escape" && open) setOpen(false);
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
          if (e.detail === 0 && !open) intoCalendar(startDate);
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
  timeZone?: string; // whose time "Sekarang" is, with a tzLabel that says it: a branch in WITA or WIT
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
  tzLabel = WIB,
  timeZone,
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
  const isMobile = useIsPhone();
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
    required,
    disabled,
    says: { unreadable: "Jam tidak terbaca. Contoh: 10.00.", missing: "Pilih jam terlebih dahulu." },
    onBack: () => { if (!isControlled) setInternalVal(null); },
  });
  const isInvalid = typed.invalid || isWrong(ariaInvalid);
  const { inputRef } = typed;

  const intoHours = () => intoPanel('[data-hour][tabindex="0"]');
  const timePanel = (
    <TimeColumnsPanel
      hh={cur.hh}
      mm={cur.mm}
      hasValue={Boolean(resolvedVal)}
      min={min}
      max={max}
      allowMidnightEnd={allowMidnightEnd}
      tzLabel={tzLabel}
      timeZone={timeZone}
      touchLarge={isMobile}
      onSelect={(h, m) => {
        typed.pick(`${pad2(h)}:${pad2(m)}`);
      }}
      onNow={tzLabel === WIB || timeZone ? () => { // "Waktu cabang" without a zone: what time it is there is not known here
        typed.pick(nowJakartaTime(false, timeZone));
        setOpen(false);
      } : undefined}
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
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (open) intoHours();
            else setOpen(true);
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
          if (e.detail === 0 && !open) intoHours();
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

  const titleText = sheetTitle ?? autoTitle ?? `Pilih jam (${tzLabel})`;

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
          description={`Pilih jam (00 sampai 23) dan menit (00 sampai 59) dalam format 24 jam ${tzLabel.replace(" · ", " ")}.`}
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
