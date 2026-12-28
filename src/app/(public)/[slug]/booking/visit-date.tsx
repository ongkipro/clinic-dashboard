"use client";
// The date of step 2. The server sends the browser's own field, which works without JavaScript and stays the field that is sent, checked and
// typed in. Once the page runs, a press on it opens the calendar of the app instead of the browser's: that part (day-calendar.tsx) is loaded at
// the first touch, so the page itself stays as light as it was. If it does not arrive, the browser's own calendar is back.
import { type ComponentProps, type ComponentType, useRef, useState, useSyncExternalStore } from "react";
import { Input } from "../../../../components/ui/input";
import type { DayCalendarProps } from "./day-calendar";

const never = () => () => {};

export function VisitDate(props: Omit<ComponentProps<"input">, "type" | "ref"> & { min: string; max: string }) {
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [Calendar, setCalendar] = useState<ComponentType<DayCalendarProps> | null>(null);
  const [shown, setShown] = useState({ n: 0, open: false, day: "" });
  const [own, setOwn] = useState(true); // our calendar, not the browser's
  const running = useSyncExternalStore(never, () => true, () => false);
  const load = () => import("./day-calendar");

  const show = async () => {
    try {
      const { DayCalendar } = await load();
      setCalendar(() => DayCalendar);
      setShown((s) => ({ n: s.n + 1, open: true, day: field.current?.value ?? "" })); // n: it opens at the day that stands there now
    } catch {
      setOwn(false);
      try { field.current?.showPicker(); } catch { field.current?.focus(); } // the next press reaches the field itself
    }
  };
  const pick = (day: string) => {
    setShown((s) => ({ ...s, open: false }));
    if (!field.current || field.current.value === day) return;
    field.current.value = day;
    field.current.dispatchEvent(new Event("input", { bubbles: true })); // FollowChoice loads the hours of this day
  };
  return (
    <span className="relative block min-w-0">
      <Input
        {...props}
        ref={field}
        type="date"
        onKeyDown={(e) => {
          if (!own || !(e.key === " " || (e.altKey && e.key === "ArrowDown"))) return; // the keys that open the browser's calendar
          e.preventDefault();
          void show();
        }}
      />
      {running && own && (
        <button ref={button} type="button" tabIndex={-1} onPointerEnter={() => void load().catch(() => {})} onClick={() => void show()} className="absolute inset-0 cursor-pointer rounded-md">
          <span className="sr-only">Buka kalender</span>
        </button>
      )}
      {Calendar && (
        <Calendar key={shown.n} anchor={field} open={shown.open} onOpenChange={(open) => setShown((s) => ({ ...s, open }))} day={shown.day} min={props.min} max={props.max} onPick={pick}
          back={() => button.current?.focus({ preventScroll: true })} />
      )}
    </span>
  );
}
