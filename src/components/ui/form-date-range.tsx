"use client";
// The period picker (dari, sampai): one field, two names. In a filter a button with presets that look back; in a form (`typed`) the frame of
// form-date.tsx, whose text can be typed too, without presets. The calendar, the frame and the typed text are those of form-date.tsx.
import * as React from "react";
import { cn } from "cn";
import { CalendarRangeIcon, ChevronDownIcon } from "lucide-react";
import { whole } from "../templates/whole";
import { MAX_PERIOD_DAYS } from "./period-notice";
import { PickerSheet } from "./picker-sheet";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./popover";
import { useIsPhone } from "./use-mobile";
import { CalendarPanel, daysInMonth, FRAME, FRAME_BUTTON, FRAME_INVALID, FRAME_VALID, formatDateId, intoCalendar, isWrong, nearest, parseIsoDate, parseUserDateInput, resolveLabelForInput, shiftIsoDays, toIsoDate, todayJakartaIso, useTypedText } from "./form-date";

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

export type Period = { from: string; to: string };
const NONE: Period = { from: "", to: "" };

/** The period as the field shows it; parseUserRangeInput reads every one of these back. */
export function formatPeriodId({ from, to }: Period, openEnd = false): string {
  if (from && to) return from === to ? formatDateId(from) : `${formatDateId(from)} – ${formatDateId(to)}`;
  if (from) return openEnd ? `mulai ${formatDateId(from)}` : `${formatDateId(from)} – …`;
  return to ? `sampai ${formatDateId(to)}` : "";
}

/** "1/12/2026 sampai 5/12/2026", with a dash or s.d. between them too; one date is one day; "mulai ..." has no end yet. Null: not readable.
 *  The order is kept as typed, so a wrong year is refused by the server and not turned round in silence. */
export function parseUserRangeInput(raw: string): Period | null {
  const s = raw.trim();
  if (!s) return NONE;
  const day = parseUserDateInput(s);
  if (day) return { from: day, to: day };
  const last = /^(?:sampai|hingga|s[./]?d\.?)\s+(.+)$/i.exec(s);
  const to = last && parseUserDateInput(last[1]);
  if (to) return { from: "", to };
  const first = /^(?:mulai|sejak|dari)\s+(.+)$/i.exec(s)?.[1];
  const open = first ?? /^(.+?)\s*[–—-]\s*(?:…|\.{3})?$/.exec(s)?.[1];
  const from = open && parseUserDateInput(open);
  if (from) return { from, to: "" };
  const both = first ?? s;
  for (const m of both.matchAll(/\s*(?:[–—-]|\b(?:sampai|hingga|s[./]?d\.?)(?=\s))\s*/gi)) {
    const a = parseUserDateInput(both.slice(0, m.index)), b = parseUserDateInput(both.slice(m.index + m[0].length));
    if (a && b) return { from: a, to: b };
  }
  return null;
}

/** What the server says about the two dates, under their one field: both when they differ. */
export const periodError = (...said: (string | undefined)[]) => [...new Set(said.filter(Boolean))].join(" ") || undefined;

/** A day pressed in the calendar. `done`: the period is complete and the calendar closes. */
export function pressDay({ from }: Period, ending: boolean, iso: string, openEnd = false): Period & { done: boolean } {
  if (!ending || !from) return { from: iso, to: openEnd ? "" : iso, done: false };
  return iso < from ? { from: iso, to: from, done: true } : { from, to: iso, done: true };
}

export type FormDateRangePickerProps = {
  id?: string;
  fromName?: string;
  toName?: string;
  defaultFrom?: string;
  defaultTo?: string;
  /** Set together with onValueChange when the form keeps the values itself. */
  value?: Period;
  onValueChange?: (period: Period) => void;
  min?: string;
  max?: string;
  minEnd?: string; // the last day may not lie before it, the first day may
  maxDays?: number | null; // how far apart the two dates may be; null for a list or a form that has no such bound
  /** A field of a form: the text can be typed, an empty required field stops the send, a form reset takes it back. */
  typed?: boolean;
  presets?: boolean;
  required?: boolean;
  openEnd?: boolean; // the last day may stay empty, which means no end
  disabled?: boolean;
  placeholder?: string;
  sheetTitle?: string;
  className?: string;
  wrapperClassName?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
};

export function FormDateRangePicker({
  id,
  fromName = "dari",
  toName = "sampai",
  defaultFrom = "",
  defaultTo = "",
  value,
  onValueChange,
  min,
  max,
  minEnd,
  typed: isTyped = false,
  maxDays = isTyped ? null : MAX_PERIOD_DAYS,
  presets: withPresets = !isTyped,
  required = false,
  openEnd = false,
  disabled = false,
  placeholder = isTyped ? "Pilih tanggal" : "Pilih periode",
  sheetTitle,
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: FormDateRangePickerProps) {
  const isMobile = useIsPhone();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);

  // null follows the defaults, and a form reset returns to null (the rule of FormDatePicker): a refusal brings the typed days back as defaults.
  const [chosen, setChosen] = React.useState<Period | null>(null);
  const period = value ?? chosen ?? { from: defaultFrom, to: defaultTo };
  const { from, to } = period;
  const set = (next: Period) => {
    if (!value) setChosen(next);
    onValueChange?.(next);
  };
  const [pickingEnd, setPickingEnd] = React.useState(false);

  const todayIso = React.useMemo(() => (isTyped ? todayJakartaIso() : max ?? todayJakartaIso()), [isTyped, max]);
  const presets = React.useMemo(() => (withPresets ? buildDateRangePresets(todayIso, max) : []), [withPresets, todayIso, max]);
  const activePresetId = React.useMemo(() => {
    const exactMonth = presets.find((pr) => pr.id === "this_month" && pr.from === from && pr.to === to);
    if (exactMonth) return exactMonth.id;
    return presets.find((pr) => pr.from === from && pr.to === to)?.id ?? null;
  }, [presets, from, to]);
  const startIso = parseIsoDate(to) ? to : parseIsoDate(from) ? from : nearest(todayIso, min, max);
  const seed = parseIsoDate(startIso) ?? { y: 2026, m: 11, d: 1 };
  const [viewY, setViewY] = React.useState(seed.y);
  const [viewM, setViewM] = React.useState(seed.m);

  const typed = useTypedText({
    parse: (raw) => {
      const p = parseUserRangeInput(raw);
      return p && `${p.from}/${p.to}`;
    },
    commit: (v) => set({ from: v.split("/")[0], to: v.split("/")[1] }),
    filled: Boolean(from && (to || openEnd)),
    required,
    disabled,
    says: { unreadable: "Tanggal tidak terbaca. Contoh: 1/12/2026 sampai 5/12/2026.", missing: openEnd ? "Pilih tanggal mulainya dulu." : "Pilih tanggal awal dan akhir." },
    onBack: () => setChosen(null),
  });
  const pick = (p: Period) => typed.pick(`${p.from}/${p.to}`);
  const { inputRef } = typed;
  const isInvalid = typed.invalid || isWrong(ariaInvalid);

  // While the last day is chosen, a day too far from the first or before the earliest end cannot be pressed.
  const far = pickingEnd && from && maxDays !== null ? { min: shiftIsoDays(from, -maxDays), max: shiftIsoDays(from, maxDays) } : null;
  const lowest = [min, far?.min, pickingEnd ? minEnd : undefined].filter((d) => d !== undefined).sort().at(-1);
  const highest = far && (!max || far.max < max) ? far.max : max;

  const show = (iso: string) => {
    const p = parseIsoDate(iso);
    if (!p) return;
    setViewY(p.y);
    setViewM(p.m);
  };
  const handleOpenChange = (next: boolean) => {
    if (next) {
      show(startIso);
      setPickingEnd(Boolean(from && !to)); // the first day stands: only the last one is asked
      if (isTyped && isMobile && !sheetTitle) setAutoTitle(resolveLabelForInput(inputRef.current));
    }
    setOpen(next);
  };

  const applyPreset = (pr: DateRangePreset) => {
    pick(pr);
    setPickingEnd(false);
    show(pr.to);
    setOpen(false);
  };

  const handleDayClick = (iso: string) => {
    const { done, ...next } = pressDay(period, pickingEnd, iso, openEnd);
    pick(next);
    setPickingEnd(!done);
    if (done) setOpen(false);
  };

  const triggerBtn = (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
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
        <span className="min-w-0 tabular">{formatPeriodId(period) || placeholder}</span>
      </span>
      <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const shown = typed.text ?? formatPeriodId(period, openEnd);
  const typedField = (
    <span className={cn(FRAME, disabled && "pointer-events-none bg-muted shadow-none", isInvalid ? FRAME_INVALID : FRAME_VALID, className)}>
      {/* One line of an input cuts the end date with large text. While nobody types in it, its text is drawn by the span over it, which goes on to a second line
          between the two dates and gives the field its height. It reaches over the frame's border (-my-px), so a press on the edge meets the input too and
          the input has the full target. */}
      <span className="-my-px grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] items-center self-stretch">
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode={isMobile ? "none" : "text"}
          autoComplete="off"
          value={shown}
          placeholder={placeholder}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-describedby={typed.describedBy(ariaDescribedBy)}
          aria-required={required || undefined}
          aria-invalid={isInvalid || undefined}
          data-slot="date-range-input"
          onChange={(e) => {
            if (typed.onType(e.target.value)) show(parseUserRangeInput(e.target.value)?.from ?? "");
          }}
          onBlur={typed.onBlur}
          onClick={() => !disabled && !open && handleOpenChange(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (open) intoCalendar(startIso);
              else handleOpenChange(true);
            } else if (e.key === "Escape" && open) setOpen(false);
          }}
          className={cn(
            "peer col-start-1 row-start-1 h-full w-full min-w-0 border-0 bg-transparent py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 text-foreground tabular outline-none disabled:text-muted-foreground focus-visible:border-transparent focus-visible:shadow-none",
            shown && "not-focus:text-transparent disabled:text-transparent",
          )}
        />
        {shown && (
          <span aria-hidden="true" data-slot="date-range-text" className={cn("pointer-events-none col-start-1 row-start-1 min-w-0 py-1.5 pr-1 pl-3 text-[length:var(--control-text)] leading-5 tabular peer-focus:invisible forced-colors:invisible [overflow-wrap:anywhere]", disabled ? "text-muted-foreground" : "text-foreground")}>{whole(shown)}</span>
        )}
      </span>
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          handleOpenChange(!open);
          if (e.detail === 0 && !open) intoCalendar(startIso);
        }}
        className={cn(FRAME_BUTTON, "self-stretch min-w-[var(--target)]")}
      >
        <CalendarRangeIcon aria-hidden="true" className="size-4" />
        <span className="sr-only">Buka kalender</span>
      </button>
    </span>
  );

  // Dari and Sampai say which of the two the next press sets; pressing one changes only that one's turn.
  const turn = (end: boolean, label: string, iso: string) => (
    <button
      type="button"
      aria-pressed={pickingEnd === end}
      disabled={end && !from}
      onClick={() => {
        setPickingEnd(end);
        show(iso);
      }}
      className={cn(
        isMobile ? "min-h-11" : "min-h-7",
        "cursor-pointer rounded-md px-2 text-left tabular outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
        pickingEnd === end ? "bg-background font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}: {formatDateId(iso) || "-"}
    </button>
  );
  const rangeBadge = (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-1 rounded-md bg-muted/70 p-1 text-xs">
        {turn(false, "Dari", from)}
        <span aria-hidden="true" className="text-muted-foreground">→</span>
        {turn(true, "Sampai", to)}
      </div>
      <p role="status" className="m-0 px-2.5 text-xs text-muted-foreground">
        {!pickingEnd ? "Pilih tanggal awal." : openEnd ? "Pilih tanggal akhir, atau biarkan tanpa akhir." : maxDays === null ? "Pilih tanggal akhir." : `Pilih tanggal akhir, paling lama ${maxDays} hari.`}
      </p>
      {openEnd && from && (pickingEnd || to) && (
        <button
          type="button"
          onClick={() => {
            pick({ from, to: "" });
            setOpen(false);
          }}
          className={cn(isMobile ? "min-h-11" : "min-h-8", "cursor-pointer justify-self-start rounded-md px-2.5 text-xs font-medium text-primary outline-none hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring")}
        >
          Tanpa tanggal akhir
        </button>
      )}
    </div>
  );

  const calendar = (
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
      min={lowest}
      max={highest}
      touchLarge={isMobile}
      onSelectDate={handleDayClick}
      showClear={isTyped && !required && Boolean(from || to)}
      onClear={() => {
        pick(NONE);
        setOpen(false);
      }}
    />
  );

  const popover = (
    <PopoverContent
      align="start"
      onClick={(e) => e.stopPropagation()}
      {...(isTyped && {
        onOpenAutoFocus: (e: Event) => e.preventDefault(),
        onCloseAutoFocus: typed.backIfLost,
        onInteractOutside: (e: { target: EventTarget | null; preventDefault: () => void }) => {
          if (e.target instanceof Node && inputRef.current?.closest("[data-slot='form-date-range-wrapper']")?.contains(e.target)) e.preventDefault();
        },
      })}
      className="w-auto max-w-[calc(100vw-2rem)] p-0"
    >
      <div className="flex flex-col sm:flex-row">
        {withPresets && (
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
        )}
        <div className="grid w-[19rem] gap-2.5 p-3 pointer-coarse:w-[22.5rem]">
          {rangeBadge}
          {calendar}
        </div>
      </div>
    </PopoverContent>
  );

  return (
    <span data-slot="form-date-range-wrapper" className={cn("inline-grid w-full min-w-0 gap-1", wrapperClassName)}>
      <input type="hidden" name={fromName} value={from} disabled={disabled} />
      <input type="hidden" name={toName} value={to} disabled={disabled} />
      {isTyped ? (
        <Popover open={open && !isMobile} onOpenChange={handleOpenChange}>
          <PopoverAnchor asChild>{typedField}</PopoverAnchor>
          {popover}
        </Popover>
      ) : isMobile ? (
        triggerBtn
      ) : (
        <Popover open={open} onOpenChange={handleOpenChange}>
          <PopoverTrigger asChild>{triggerBtn}</PopoverTrigger>
          {popover}
        </Popover>
      )}
      {isMobile && (
        <PickerSheet
          slot="date-range-sheet"
          open={open}
          onOpenChange={handleOpenChange}
          title={sheetTitle ?? autoTitle ?? "Pilih periode"}
          description="Pilih rentang tanggal awal dan akhir periode."
          closeLabel="Selesai"
          onCloseAutoFocus={(e) => {
            if (isTyped) typed.backToField(e);
            else if (triggerRef.current?.isConnected) {
              e.preventDefault();
              triggerRef.current.focus();
            }
          }}
        >
          <div className="grid gap-3 overflow-y-auto p-4 max-[365px]:px-[8px]">
            {withPresets && (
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
            )}
            <div className="grid gap-2.5 rounded-[var(--radius-group)] border border-border bg-card p-3 max-[365px]:px-[6px]">
              {rangeBadge}
              {calendar}
            </div>
          </div>
        </PickerSheet>
      )}
      {typed.note}
    </span>
  );
}
