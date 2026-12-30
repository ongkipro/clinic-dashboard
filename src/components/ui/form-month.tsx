"use client";
// The month picker (YYYY-MM). The frame and the typed text are those of form-date.tsx.
import * as React from "react";
import { cn } from "cn";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { PickerSheet } from "./picker-sheet";
import { Popover, PopoverAnchor, PopoverContent } from "./popover";
import { useIsPhone } from "./use-mobile";
import { ARROW_OFF, FRAME, FRAME_BUTTON, FRAME_INVALID, FRAME_VALID, MONTHS_FULL, MONTHS_SHORT, intoPanel, isMonthDisabled, isWrong, nearest, resolveLabelForInput, stepFocus, toIsoMonth, todayJakartaIso, useTypedText } from "./form-date";

const ISO_MONTH_RE = /^(\d{4})-(\d{2})$/;

export function parseIsoMonth(iso: string | null | undefined): { y: number; m: number } | null {
  if (!iso) return null;
  const match = ISO_MONTH_RE.exec(iso.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) return null;
  return { y, m };
}

export function formatMonthId(iso: string | null | undefined): string {
  const p = parseIsoMonth(iso);
  if (!p) return "";
  return `${MONTHS_FULL[p.m - 1]} ${p.y}`;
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

export function MonthPanel({
  start,
  value,
  min,
  max,
  large = false,
  onPick,
  clearLabel,
  onClear,
}: {
  start: string;
  value?: string;
  min?: string;
  max?: string;
  large?: boolean;
  onPick: (isoMonth: string) => void;
  clearLabel?: string;
  onClear?: () => void;
}) {
  const seed = parseIsoMonth(start) ?? { y: 2026, m: 11 };
  const [viewY, setViewY] = React.useState(seed.y);
  const [focusMonth, setFocusMonth] = React.useState(seed.m);
  const minY = min ? Number(min.slice(0, 4)) : undefined;
  const maxY = max ? Number(max.slice(0, 4)) : undefined;
  const selectedMonth = value && value.startsWith(`${String(viewY).padStart(4, "0")}-`) ? Number(value.slice(5, 7)) : undefined;
  const monthStop = [focusMonth, selectedMonth, ...MONTHS_SHORT.map((_, i) => i + 1)].find(
    (m): m is number => m !== undefined && !isMonthDisabled(toIsoMonth(viewY, m), min, max),
  );

  return (
    <div className="grid gap-3 select-none">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setViewY((y) => (minY !== undefined ? Math.max(minY, y - 1) : y - 1))}
          aria-disabled={(minY !== undefined && viewY <= minY) || undefined}
          aria-label="Tahun sebelumnya"
          className={cn(
            large ? "size-[44px]" : "size-8 pointer-coarse:size-11",
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground hover:bg-accent active:bg-pressed",
            ARROW_OFF,
          )}
        >
          <ChevronLeftIcon aria-hidden="true" className="size-4" />
        </button>
        <span aria-live="polite" aria-atomic="true" className="text-sm font-semibold tabular text-foreground">{viewY}</span>
        <button
          type="button"
          onClick={() => setViewY((y) => (maxY !== undefined ? Math.min(maxY, y + 1) : y + 1))}
          aria-disabled={(maxY !== undefined && viewY >= maxY) || undefined}
          aria-label="Tahun berikutnya"
          className={cn(
            large ? "size-[44px]" : "size-8 pointer-coarse:size-11",
            "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground hover:bg-accent active:bg-pressed",
            ARROW_OFF,
          )}
        >
          <ChevronRightIcon aria-hidden="true" className="size-4" />
        </button>
      </div>
      <div role="group" aria-label={`Bulan ${viewY}`} onKeyDown={(e) => stepFocus(e, 3)} className="grid grid-cols-3 gap-1.5">
        {MONTHS_SHORT.map((lbl, idx) => {
          const iso = toIsoMonth(viewY, idx + 1);
          const disabledMo = isMonthDisabled(iso, min, max);
          const active = iso === value;
          return (
            <button
              key={iso}
              type="button"
              disabled={disabledMo}
              data-month={iso}
              tabIndex={idx + 1 === monthStop ? 0 : -1}
              onFocus={() => setFocusMonth(idx + 1)}
              aria-label={`${MONTHS_FULL[idx]} ${viewY}`}
              aria-pressed={active}
              onClick={() => onPick(iso)}
              className={cn(
                large ? "min-h-11 text-base" : "min-h-9 text-sm pointer-coarse:min-h-11",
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
      {clearLabel && onClear && (
        <button
          type="button"
          onClick={onClear}
          className={cn(large ? "min-h-11" : "min-h-8", "cursor-pointer justify-self-start rounded-md px-2.5 text-xs font-medium text-primary outline-none hover:bg-accent active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring")}
        >
          {clearLabel}
        </button>
      )}
    </div>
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
  /** Words of the button that empties the field, where empty means something ("Terus berjalan"). Without it the calendar has no such button. */
  clearLabel?: string;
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
  clearLabel,
  sheetTitle,
  className,
  wrapperClassName,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: FormMonthPickerProps) {
  const isMobile = useIsPhone();
  const [open, setOpen] = React.useState(false);
  const [opens, setOpens] = React.useState(0);
  const [autoTitle, setAutoTitle] = React.useState<string | null>(null);

  const isControlled = value !== undefined;
  const initialIso = parseIsoMonth(defaultValue) ? defaultValue! : "";
  // null follows the current defaultValue, and a form reset returns to null (the rule of FormDatePicker).
  const [internalIso, setInternalIso] = React.useState<string | null>(null);
  const resolvedIso = isControlled ? value : (internalIso ?? initialIso);

  const thisMonthIso = React.useMemo(() => todayJakartaIso().slice(0, 7), []);
  const startIso = parseIsoMonth(resolvedIso) ? resolvedIso : nearest(thisMonthIso, min?.slice(0, 7), max?.slice(0, 7));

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
    onBack: () => { if (!isControlled) setInternalIso(null); },
  });
  const isInvalid = typed.invalid || isWrong(ariaInvalid);
  const { inputRef } = typed;

  const openPicker = (nextOpen: boolean) => {
    if (nextOpen) {
      setOpens((n) => n + 1);
      if (isMobile && !sheetTitle) setAutoTitle(resolveLabelForInput(inputRef.current));
    }
    setOpen(nextOpen);
  };

  const intoMonths = () => intoPanel(`[data-month="${startIso}"]`, "[data-month]");

  const monthGrid = (
    <MonthPanel
      key={opens}
      start={startIso}
      value={resolvedIso}
      min={min}
      max={max}
      large={isMobile}
      onPick={(iso) => {
        typed.pick(iso);
        setOpen(false);
      }}
      clearLabel={clearLabel}
      onClear={() => {
        typed.pick("");
        setOpen(false);
      }}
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
        inputMode="none"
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
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (open) intoMonths();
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
          if (e.detail === 0 && !open) intoMonths();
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
