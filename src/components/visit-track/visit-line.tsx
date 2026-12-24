"use client";
// The short form of the Jalur Kunjungan for a worklist (DECIDED-q-ux UX-1): the step in words, a thin bar of the ten steps and one line that
// says what the visit waits for. Pressing the row opens the full track (VisitTrack) in place, one visit at a time, so the desk sees everybody
// who is in the clinic at once. Inside a WorkRow: `mid={<VisitLine .../>}` and `<VisitMore id>` as its children, all under one <OneVisitOpen>.
import { cn } from "cn";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import { type StepState, VISIT_STEPS, type VisitStep } from "./visit-track";

const Open = createContext<{ id: string | null; press: (id: string) => void }>({ id: null, press: () => {} });

export function OneVisitOpen({ children }: { children: React.ReactNode }) {
  const [id, setId] = useState<string | null>(null);
  const value = useMemo(() => ({ id, press: (x: string) => setId((was) => (was === x ? null : x)) }), [id]);
  return <Open value={value}>{children}</Open>;
}

// The colours of the full track.
const PART: Record<StepState, string> = {
  selesai: "bg-primary/45", berjalan: "bg-primary", terblokir: "bg-[var(--danger)]",
  tidak_perlu: "bg-transparent outline outline-1 -outline-offset-1 outline-dashed outline-[var(--separator)]", belum: "bg-[var(--separator)]",
};

/** `at`: the step to name. `note`: what the visit waits for; `tone` danger only for a fault, never for work that is under way (UX-8). */
export function VisitLine({ id, name, at, states, note, tone = "plain" }: {
  id: string; name: string; at: VisitStep; states: Partial<Record<VisitStep, StepState>>; note?: string | null; tone?: "plain" | "warning" | "danger";
}) {
  const { id: open, press } = useContext(Open);
  const on = open === id;
  return (
    // data-stretch: the button covers the row (rows.tsx), links and buttons of the row stand above it
    <button type="button" data-stretch="" data-slot="visit-line" aria-expanded={on} aria-controls={on ? `${id}-jalur` : undefined} onClick={() => press(id)}
      className="grid w-full min-w-0 cursor-pointer gap-1 rounded-sm bg-transparent p-0 text-left text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 text-sm leading-5 [overflow-wrap:anywhere]">
          <span className="sr-only">{`Jalur kunjungan ${name}: `}</span>
          <span className="font-medium">{at}</span><span className="text-muted-foreground tabular-nums">{`, langkah ${VISIT_STEPS.indexOf(at) + 1} dari ${VISIT_STEPS.length}`}</span>
        </span>
        <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--dur-press)] motion-reduce:transition-none", on && "rotate-180")} />
      </span>
      <span aria-hidden="true" className="flex h-1 min-w-0 gap-0.5">
        {VISIT_STEPS.map((step) => <span key={step} data-state={states[step] ?? "belum"} className={cn("h-full min-w-0 flex-1 rounded-full forced-colors:border", PART[states[step] ?? "belum"])} />)}
      </span>
      {note && (
        <span data-slot="visit-note" data-tone={tone} className={cn("flex min-w-0 items-start gap-1 text-xs leading-4 [overflow-wrap:anywhere]", tone === "danger" ? "font-medium text-[var(--danger)]" : tone === "warning" ? "text-warning" : "text-muted-foreground")}>
          {tone === "danger" && <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />}
          <span className="min-w-0">{note}</span>
        </span>
      )}
    </button>
  );
}

/** What stands under the row while it is open. */
export function VisitMore({ id, children }: { id: string; children: React.ReactNode }) {
  return useContext(Open).id === id ? <div id={`${id}-jalur`} data-slot="visit-more" className="arrive relative z-[1] grid min-w-0 gap-2 pt-1 pb-1">{children}</div> : null;
}
