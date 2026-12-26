// The filters of a list (UX4D-08), one toolbar row as in Volum: a "Filter (n)" button that opens the fields, then the applied filters, each
// a link that drops it. The page keeps its own <form method="get" className={FILTER_FORM}> with its fields (GET works without JavaScript, and
// tests/ui/form-method.test.ts reads which fields travel in the address). The panel is a native <details>: closed, its fields are still
// submitted. Its scrim is a part of <summary>, so a press beside the panel closes it. filter-panel.tsx adds the closing movement, the focus
// and Escape; without JavaScript the <details> does the rest.
import { cn } from "cn";
import { CirclePlus, X } from "lucide-react";
import Link from "next/link";
import { Button, buttonVariants } from "../ui/button";
import { FilterPanel } from "./filter-panel";

// No container query here: containment would catch the fixed panel of the phone.
export const FILTER_FORM = "flex min-w-0 flex-wrap items-center gap-2 print:hidden";

export type AppliedFilter = { label: string; clearHref: string }; // "Peran: Dokter"; the address without it

const PANEL =
  "overlay-panel origin-top-left outline-none fixed inset-x-0 bottom-0 z-50 grid max-h-[80dvh] min-w-0 grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto rounded-t-[var(--radius-sheet)] border border-border bg-popover p-4 pb-[calc(16px+env(safe-area-inset-bottom))] text-popover-foreground shadow-md " +
  "min-[700px]:absolute min-[700px]:inset-x-auto min-[700px]:bottom-auto min-[700px]:left-[var(--shift,0px)] min-[700px]:top-[calc(100%+4px)] min-[700px]:max-h-none min-[700px]:w-80 min-[700px]:max-w-[calc(100vw-6rem)] min-[700px]:overflow-visible min-[700px]:rounded-lg min-[700px]:pb-4";

// resetHref: "Hapus Filter" beside the chips; leave it out when the list state below already offers it.
export function FilterFields({ applied = [], resetHref, children }: { applied?: AppliedFilter[]; resetHref?: string; children: React.ReactNode }) {
  return (
    <>
      {/* the key: a chip is a soft navigation, and a field keeps its first defaultValue; other filters mean new fields, and a closed panel */}
      <FilterPanel
        key={applied.map((a) => a.label).join("|")}
        className="group/filter relative min-w-0"
        panelClass={PANEL}
        summaryClass={cn(
          buttonVariants({ variant: "outline", size: "sm" }),
          // no press scale: a scaled <summary> would hold its own scrim inside itself
          "scale-none! cursor-pointer list-none border-dashed [&::-webkit-details-marker]:hidden",
          "group-data-leaving/filter:before:hidden group-open/filter:before:fixed group-open/filter:before:inset-0 group-open/filter:before:z-40 group-open/filter:before:cursor-default max-[699px]:group-open/filter:before:bg-[var(--scrim)]",
        )}
        label={<><CirclePlus aria-hidden="true" className="size-4" />{applied.length > 0 ? `Filter (${applied.length})` : "Filter"}</>}
      >
        {children}
        <Button type="submit" className="w-full">Terapkan</Button>
      </FilterPanel>
      {applied.length > 0 && (
        <>
          <ul aria-label="Filter aktif" className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0">
            {applied.map((a) => (
              <li key={a.label} className="min-w-0">
                <Link
                  href={a.clearHref}
                  prefetch={false}
                  aria-label={`Hapus filter ${a.label}`}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "border-transparent bg-tint-select text-tint-ink no-underline hover:bg-tint-select-hover active:bg-tint-select-active")}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">{a.label}</span>
                  <X aria-hidden="true" className="size-3.5 shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
          {resetHref && <Link href={resetHref} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline")}>Hapus Filter</Link>}
        </>
      )}
    </>
  );
}
