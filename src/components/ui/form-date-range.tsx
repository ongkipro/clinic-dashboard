"use client";
// The period picker (dari, sampai) with its presets. The calendar and the parsing of a date are those of form-date.tsx.
import * as React from "react";
import { cn } from "cn";
import { CalendarRangeIcon, ChevronDownIcon } from "lucide-react";
import { MAX_PERIOD_DAYS } from "./period-notice";
import { PickerSheet } from "./picker-sheet";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { useIsPhone } from "./use-mobile";
import { CalendarPanel, daysInMonth, formatDateId, parseIsoDate, shiftIsoDays, toIsoDate, todayJakartaIso } from "./form-date";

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
  maxDays?: number | null; // how far apart the two dates may be; null for a list that has no such bound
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
  maxDays = MAX_PERIOD_DAYS,
  disabled = false,
  sheetTitle = "Pilih periode",
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
}: FormDateRangePickerProps) {
  const isMobile = useIsPhone();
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

  // While the second date is chosen, a day too far from the first cannot be pressed.
  const far = pickingEnd && maxDays !== null ? { min: shiftIsoDays(from, -maxDays), max: shiftIsoDays(from, maxDays) } : null;
  const lowest = far && (!min || far.min > min) ? far.min : min;
  const highest = far && (!max || far.max < max) ? far.max : max;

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
    <div className="grid gap-1">
    <div className="flex items-center justify-between gap-2 rounded-md bg-muted/70 px-2.5 py-1.5 text-xs">
      <span className={cn("tabular", !pickingEnd ? "font-medium text-foreground" : "text-muted-foreground")}>
        Dari: {formatDateId(from) || "-"}
      </span>
      <span className="text-muted-foreground">→</span>
      <span className={cn("tabular", pickingEnd ? "font-medium text-foreground" : "text-muted-foreground")}>
        Sampai: {formatDateId(to) || "-"}
      </span>
    </div>
    {pickingEnd && <p className="m-0 px-2.5 text-xs text-muted-foreground">{maxDays === null ? "Pilih tanggal akhir." : `Pilih tanggal akhir, paling lama ${maxDays} hari.`}</p>}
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
                  min={lowest}
                  max={highest}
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
                  min={lowest}
                  max={highest}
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
