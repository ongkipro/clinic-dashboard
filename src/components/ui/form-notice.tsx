"use client";
// The answer to a form action, inline beside the form (system review L-UX4-D §3.1; no toasts for money or clinical results): a refusal
// in a danger panel (role="alert", data-slot="form-error") and a success in a success panel (role="status", data-slot="form-ok").
// Both are keyed on every new answer object with RefusalAlert's count (HYG-AUDIT-96): an identical refusal pressed twice is inserted
// and announced again, while a re-render with the same answer (typing, a toggle, pending) keeps the node. A refusal that names
// `fields` (input name -> message; each Field shows its own) moves focus to the first of them in the form's order and, with two or
// more, lists them as links to the fields (GOV.UK error summary). Without `fields` focus stays where it is. Children are details of a
// refusal (blockers, violations), shown inside its panel.
import { CheckCircle2, OctagonAlert } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useState } from "react";
import { cn } from "cn";
import { clearOfFoot } from "./foot-clear";
import { NOTICE_PANEL, NOTICE_REFUSED as REFUSED } from "./form-styles";
import { useAnswerCount } from "./refusal-alert";

export type FormAnswer = { error?: string; ok?: string; fields?: Record<string, string> };

const DONE = `${NOTICE_PANEL} arrive border-success/25 bg-success-soft text-success`;
const ICON = "mt-0.5 size-4 shrink-0";
const TEXT = "min-w-0 [overflow-wrap:anywhere]";

/** The control to focus for the first of `names` in the form's order. A picker (FormSelect, FormCombobox, FormDatePicker) posts
 *  through a hidden input, so inside a Field the control its label points at is focused instead. */
export function firstInvalid(form: HTMLFormElement, names: readonly string[]): HTMLElement | null {
  const el = Array.from(form.elements as ArrayLike<Element & { name?: string }>).find((e) => !!e.name && names.includes(e.name));
  if (!el) return null;
  const id = el.closest('[data-slot="field"]')?.querySelector("label")?.htmlFor;
  return (id ? form.ownerDocument.getElementById(id) : null) ?? (el as HTMLElement);
}

/** Whether the field already shows this very sentence: its control is described by a visible line with these words. */
function saidAt(form: HTMLFormElement, name: string, message: string): boolean {
  const by = firstInvalid(form, [name])?.getAttribute("aria-describedby")?.split(" ") ?? [];
  return by.some((id) => { const e = form.ownerDocument.getElementById(id); return e?.textContent?.trim() === message && e.offsetParent !== null; });
}

/** `solved`: fields filled in since the refusal, so the list of what is missing gets shorter; the same answer is not announced again. */
export function FormNotice({ answer, solved, className, children }: { answer: FormAnswer; solved?: Record<string, boolean>; className?: string; children?: React.ReactNode }) {
  const n = useAnswerCount(answer);
  const id = useId();
  const fields = answer.error && answer.fields ? Object.entries(answer.fields).filter(([k]) => !solved?.[k]) : [];
  useEffect(() => {
    const names = answer.error && answer.fields ? Object.keys(answer.fields) : [];
    const form = names.length ? document.getElementById(id)?.closest("form") : null;
    const first = form && firstInvalid(form, names);
    first?.focus();
    // Enter in the refused field itself moves no focus, and a refusal without a field stands where it stands: neither may wait below the edge or under a foot.
    const show = first ?? (answer.error ? document.getElementById(id) : null);
    if (!first) show?.scrollIntoView({ block: "nearest" });
    if (show) clearOfFoot(show);
  }, [answer, id]);
  // One wrong field that says the same sentence itself: once is enough for the eye. The panel is still read aloud.
  const only = answer.error && answer.fields && Object.keys(answer.fields).length === 1 && Object.values(answer.fields)[0] === answer.error ? Object.keys(answer.fields)[0] : null;
  useLayoutEffect(() => {
    const form = only ? document.getElementById(id)?.closest("form") : null;
    if (form && only && answer.error && saidAt(form, only, answer.error)) document.getElementById(id)?.setAttribute("data-twice", "");
  }, [answer, id, only]);
  // The next press can be stopped by the browser at another field ("invalid"). The refusal of the press before is over then: it would say
  // that something is wrong which was repaired.
  const [over, setOver] = useState<FormAnswer | null>(null);
  useEffect(() => {
    const form = answer.error ? document.getElementById(id)?.closest("form") : null;
    const end = () => setOver(answer);
    form?.addEventListener("invalid", end, true);
    return () => form?.removeEventListener("invalid", end, true);
  }, [answer, id]);
  if ((!answer.error && !answer.ok) || (answer.error && over === answer)) return null;
  const list = fields.length > 1 && (
    <ul className="m-0 grid list-none p-0">
      {fields.map(([name, message]) => (
        <li key={name}>
          <a href={`#${name}`} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center underline underline-offset-2" onClick={(e) => {
            const form = e.currentTarget.closest("form");
            const to = form && firstInvalid(form, [name]);
            if (!to) return;
            e.preventDefault();
            to.focus();
          }}>{message}</a>
        </li>
      ))}
    </ul>
  );
  const details = Boolean(list) || (children !== undefined && children !== null && children !== false);
  return (
    <>
      {answer.error && (details ? (
        <div key={`e${n}`} id={id} role="alert" data-slot="form-error" className={cn(REFUSED, className)}>
          <OctagonAlert aria-hidden="true" className={ICON} />
          <div className="grid min-w-0 flex-1 gap-1.5">
            <p className={cn("m-0", TEXT)}>{answer.error}</p>
            {list}
            {children}
          </div>
        </div>
      ) : (
        <p key={`e${n}`} id={id} role="alert" data-slot="form-error" className={cn(REFUSED, className, "data-twice:sr-only")}>
          <OctagonAlert aria-hidden="true" className={ICON} />
          <span className={TEXT}>{answer.error}</span>
        </p>
      ))}
      {answer.ok && (
        <p key={`o${n}`} role="status" data-slot="form-ok" className={cn(DONE, className)}>
          <CheckCircle2 aria-hidden="true" className={ICON} />
          <span className={TEXT}>{answer.ok}</span>
        </p>
      )}
    </>
  );
}
