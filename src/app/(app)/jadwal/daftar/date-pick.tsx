"use client";
// The period button of DateSteps: opens the shared calendar (day) or month grid (month) in a popover on desktop/tablet and a bottom sheet on phones.
import { cn } from "cn";
import { CalendarIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { buttonVariants } from "../../../../components/ui/button";
import { CalendarPanel, intoCalendar, intoPanel, parseIsoDate } from "../../../../components/ui/form-date";
import { MonthPanel } from "../../../../components/ui/form-month";
import { PickerSheet } from "../../../../components/ui/picker-sheet";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../components/ui/popover";
import { mayLeave } from "../../../../components/ui/unsaved";
import { useIsPhone } from "../../../../components/ui/use-mobile";

export type DateChoice = { at: string; until?: string; min?: string; max?: string; href: string } & ({ by: "day"; today: string } | { by: "month" });
// today: the branch's own day, ringed in the calendar; at: the day (YYYY-MM-DD) or month (YYYY-MM) that is shown; until: the last day of a shown range; href: the page's own address with the word TANGGAL where the chosen date goes
export const pickHref = (href: string, value: string) => href.replace("TANGGAL", value);

export function DatePick({ pick, children }: { pick: DateChoice; children: string }) {
  const router = useRouter();
  const phone = useIsPhone();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [opens, setOpens] = React.useState(0);
  const [loading, start] = React.useTransition();
  const seed = parseIsoDate(pick.at) ?? { y: 2026, m: 1, d: 1 };
  const [viewY, setViewY] = React.useState(seed.y);
  const [viewM, setViewM] = React.useState(seed.m);

  const openChange = (next: boolean) => {
    if (next) {
      setOpens((n) => n + 1);
      if (pick.by === "day") {
        const p = parseIsoDate(pick.at) ?? { y: 2026, m: 1, d: 1 };
        setViewY(p.y);
        setViewM(p.m);
      }
    }
    setOpen(next);
  };

  const choose = (value: string) => {
    setOpen(false);
    if ((pick.by === "month" && value === pick.at) || (pick.by === "day" && !pick.until && value === pick.at)) return;
    if (mayLeave()) start(() => router.push(pickHref(pick.href, value)));
  };

  const panel = pick.by === "month" ? (
    <MonthPanel
      key={opens}
      start={pick.at}
      value={pick.at}
      min={pick.min}
      max={pick.max}
      large={phone}
      onPick={choose}
    />
  ) : (
    <CalendarPanel
      key={opens}
      viewY={viewY}
      viewM={viewM}
      onViewChange={(y, m) => {
        setViewY(y);
        setViewM(m);
      }}
      selected={pick.until ? undefined : pick.at}
      rangeFrom={pick.until ? pick.at : undefined}
      rangeTo={pick.until}
      todayIso={pick.today}
      min={pick.min}
      max={pick.max}
      touchLarge={phone}
      onSelectDate={choose}
    />
  );

  return (
    <>
      <Popover open={open && !phone} onOpenChange={openChange}>
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            aria-label={`${children}, ${pick.by === "month" ? "pilih bulan" : "pilih tanggal"}`}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "tabular-nums font-semibold")}
          >
            {children}
            <CalendarIcon aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (pick.by === "month") intoPanel(`[data-month="${pick.at}"]`, "[data-month]");
            else intoCalendar(pick.at);
          }}
          className={pick.by === "month" ? "w-64 p-3" : "w-[19.5rem] p-3 pointer-coarse:w-[22.5rem]"}
        >
          {panel}
        </PopoverContent>
      </Popover>
      {phone && (
        <PickerSheet
          slot={pick.by === "month" ? "month-sheet" : "date-sheet"}
          open={open}
          onOpenChange={openChange}
          title={pick.by === "month" ? "Pilih bulan" : "Pilih tanggal"}
          description={pick.by === "month" ? "Pilih bulan dan tahun." : "Pilih tanggal pada kalender."}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          {pick.by === "month" ? (
            <div className="p-4">
              <div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px]">
                {panel}
              </div>
            </div>
          ) : (
            <div className="overflow-y-auto p-[16px] max-[365px]:px-[8px]">
              <div className="rounded-[var(--radius-group)] border border-border bg-card p-[12px] max-[365px]:px-[6px]">
                {panel}
              </div>
            </div>
          )}
        </PickerSheet>
      )}
      <span role="status" className="sr-only">{loading ? "Memuat tanggal" : ""}</span>
    </>
  );
}
