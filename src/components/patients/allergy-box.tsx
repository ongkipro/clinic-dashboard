// The allergy of a patient, the same on every page (S-care-8): the heading "Alergi" always, under it the list in red, what an empty list means, or in amber that
// it could not be read. Red only for a real allergy: an answer that only says "no" (isNegated) is a quiet line and never hides one. Text that is not clearly a "no" stays red.
import { cn } from "cn";
import { OctagonAlert } from "lucide-react";
import { isNegated } from "../../app/(app)/pemeriksaan/labels";

/** `note`: where the entry stands ("belum diverifikasi"). */
export type AllergyItem = { id: string; value: string; note?: string };
const quiet = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const noted = (x: AllergyItem) => `${x.value}${x.note ? ` (${x.note})` : ""}`;

/** `items`: null when they could not be read, which `unread` says. `none`: the words for a patient without any. `alarm`: something else in the box is red (a pregnancy).
 *  `before`: a line above the heading (the birth date). `children`: what can be done about it. */
export function AllergyBox({ items, none, unread, alarm = false, before, className, children }: {
  items: readonly AllergyItem[] | null; none?: React.ReactNode; unread?: string; alarm?: boolean; before?: React.ReactNode; className?: string; children?: React.ReactNode;
}) {
  const real = items?.filter((x) => !isNegated(x.value)) ?? [];
  const denied = items?.filter((x) => isNegated(x.value)).map(noted).join("; ");
  const state = real.length > 0 ? "recorded" : items === null ? "unread" : "none";
  return (
    <section aria-label="Alergi" data-allergy={state} className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2 rounded-[var(--radius-group)] border p-[16px] @t4/page:px-[24px]",
      state === "recorded" || alarm ? "border-destructive/40 bg-danger-soft" : state === "unread" ? "border-warning/30 bg-warning-soft/60" : "border-border bg-card", className)}>
      {before}
      <h2 className={cn("m-0 flex items-center gap-2 text-base font-semibold", state === "recorded" ? "text-destructive" : "text-foreground")}>
        {state === "recorded" ? <><OctagonAlert aria-hidden="true" className="size-4 shrink-0" />Alergi tercatat</> : "Alergi"}
      </h2>
      {real.length > 0 && <ul className="m-0 grid list-disc gap-1 pl-5 text-sm font-semibold text-destructive">{real.map((x) => <li key={x.id} className="[overflow-wrap:anywhere]">{noted(x)}</li>)}</ul>}
      {state === "unread" && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{unread}</p>}
      {denied ? <p className={quiet}>{`${real.length > 0 ? "Jawaban lain yang tercatat" : "Jawaban tercatat"}: ${denied}`}</p> : state === "none" && (typeof none === "string" ? <p className={quiet}>{none}</p> : none)}
      {children}
    </section>
  );
}
