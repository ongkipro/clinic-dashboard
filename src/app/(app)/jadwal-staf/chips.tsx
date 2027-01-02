"use client";
// The shift chips above the week grid (JDW-02): press the hours once, then press boxes or a name. They are the hours that stand in the shown week and the
// week before, so there is nothing to set up. Filling changes the form only.
import { cn } from "cn";
import { Check } from "lucide-react";
import { boxText, type CellValues } from "./week-copy";

export const FREE: CellValues = { starts: "", ends: "", bstart: "", bend: "" };
const dot = (t: string) => t.replace(":", ".");
export const kindText = (v: CellValues) => (v.starts ? `${dot(v.starts)}–${dot(v.ends)}${v.bstart ? `, istirahat ${dot(v.bstart)}–${dot(v.bend)}` : ""}` : "Libur");

export function ShiftChips({ kinds, brush, setBrush, said }: { kinds: CellValues[]; brush: CellValues | null; setBrush: (v: CellValues | null) => void; said: string }) {
  if (kinds.length === 0) return null;
  return (
    <div className="grid min-w-0 gap-1.5">
      {/* On a phone one row that scrolls: it stays in view with the days, and two rows of hours would take the room of the staff. */}
      <div role="group" aria-label="Isi cepat" className="flex min-w-0 flex-wrap items-center gap-2 max-[699px]:@min-[20rem]:-mx-1 max-[699px]:@min-[20rem]:flex-nowrap max-[699px]:@min-[20rem]:overflow-x-auto max-[699px]:@min-[20rem]:p-1 max-[699px]:@min-[20rem]:[scrollbar-width:none] max-[699px]:@min-[20rem]:*:shrink-0" onKeyDown={(e) => { if (e.key === "Escape") setBrush(null); }}>
        <span aria-hidden="true" className="text-sm text-muted-foreground">Isi cepat</span>
        {[...kinds, FREE].map((v) => {
          const on = brush !== null && boxText(brush) === boxText(v);
          return (
            <button key={boxText(v)} type="button" aria-pressed={on} onClick={() => setBrush(on ? null : v)}
              className={cn("press inline-flex min-h-8 max-md:min-h-[44px] pointer-coarse:min-h-[44px] min-w-[var(--target)] max-w-full items-center justify-center gap-1.5 rounded-md border px-3 py-1 text-sm font-medium tabular-nums active:bg-pressed focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                on ? "border-transparent bg-tint-select text-tint-ink hover:bg-tint-select-hover" : "border-border bg-background text-foreground shadow-xs hover:bg-accent")}>
              {on && <Check aria-hidden="true" className="-ml-1 size-4 shrink-0" />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{v.starts ? `${dot(v.starts)}–${dot(v.ends)}` : "Libur"}{v.bstart && <span className="text-xs font-normal"><span className="sr-only">, istirahat</span>{` (${dot(v.bstart)}–${dot(v.bend)})`}</span>}</span>
            </button>
          );
        })}
      </div>
      <p role="status" data-slot="chips-said" className="m-0 text-sm empty:hidden [overflow-wrap:anywhere]">{brush ? said ? <>{said}<span aria-hidden="true" className="text-muted-foreground"> Nama staf mengisi seminggu.</span></> : `Tekan kotak untuk ${brush.starts ? `mengisi ${kindText(brush)}` : "mengosongkannya"}, atau nama staf untuk seminggu. Tekan lagi ${brush.starts ? "jam itu" : "Libur"} bila selesai.` : ""}</p>
    </div>
  );
}
