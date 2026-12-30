"use client";
// The calendar over the date of step 2, loaded only when a visitor presses it (visit-date.tsx): under the field, or a sheet from below on a phone.
import { type CSSProperties, type RefObject, useEffect, useState } from "react";
import { CalendarPanel, intoCalendar, nearest, parseIsoDate, todayJakartaIso } from "../../../../components/ui/form-date";
import { PickerSheet } from "../../../../components/ui/picker-sheet";
import { Popover, PopoverAnchor, PopoverContent } from "../../../../components/ui/popover";
import { useIsPhone } from "../../../../components/ui/use-mobile";

export type DayCalendarProps = {
  anchor: RefObject<HTMLInputElement | null>; open: boolean; onOpenChange: (open: boolean) => void;
  day: string; min: string; max: string; onPick: (day: string) => void; /** gives the keyboard back to the field */ back: () => void;
};

export function DayCalendar({ anchor, open, onOpenChange, day, min, max, onPick, back }: DayCalendarProps) {
  const phone = useIsPhone();
  const today = parseIsoDate(min) ? min : todayJakartaIso();
  const start = parseIsoDate(day) ? day : nearest(today, min, max);
  const [view, setView] = useState(() => parseIsoDate(start)!);
  // It stands outside the page's frame, so the clinic's colour is brought along.
  const [tint] = useState(() => (anchor.current ? getComputedStyle(anchor.current).getPropertyValue("--tint").trim() : ""));
  useEffect(() => { if (open && !phone) intoCalendar(start); }, [open, phone, start]);
  const calendar = (
    <div style={tint ? ({ "--tint": tint } as CSSProperties) : undefined}>
      <CalendarPanel viewY={view.y} viewM={view.m} onViewChange={(y, m) => setView({ y, m, d: 1 })} selected={day || undefined} todayIso={today} min={min} max={max} touchLarge={phone} onSelectDate={onPick} />
    </div>
  );
  const onCloseAutoFocus = (e: Event) => { e.preventDefault(); back(); };
  if (phone) return (
    <PickerSheet slot="date-sheet" open={open} onOpenChange={onOpenChange} title="Tanggal kunjungan" description="Pilih tanggal pada kalender." onCloseAutoFocus={onCloseAutoFocus}>
      <div className="overflow-y-auto p-[16px] max-[365px]:px-[8px]"><div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px] max-[365px]:px-[6px]">{calendar}</div></div>
    </PickerSheet>
  );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor virtualRef={anchor as RefObject<HTMLInputElement>} />
      <PopoverContent align="start" onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={onCloseAutoFocus} className="w-[19.5rem] p-3 pointer-coarse:w-[22.5rem]">{calendar}</PopoverContent>
    </Popover>
  );
}
