"use client";
// The answer to a form action, inline beside the form (system review L-UX4-D §3.1; no toasts for money or clinical results): a refusal
// in a danger panel (role="alert", data-slot="form-error") and a success in a success panel (role="status", data-slot="form-ok").
// Both are keyed on every new answer object with RefusalAlert's count (HYG-AUDIT-96): an identical refusal pressed twice is inserted
// and announced again, while a re-render with the same answer (typing, a toggle, pending) keeps the node. A refusal that names
// `fields` (input name -> message; each Field shows its own) moves focus to the first of them in the form's order and, with two or
// more, lists them as links to the fields (GOV.UK error summary). Without `fields` focus stays where it is. Children are details of a
// refusal (blockers, violations), shown inside its panel.
import { CheckCircle2, OctagonAlert } from "lucide-react";
import { useEffect, useId } from "react";
import { cn } from "cn";
import { useAnswerCount } from "./refusal-alert";

export type FormAnswer = { error?: string; ok?: string; fields?: Record<string, string> };

const PANEL = "m-0 flex min-w-0 items-start gap-2 rounded-lg border px-3 py-2 text-sm font-medium";
const REFUSED = `${PANEL} border-destructive/30 bg-danger-soft text-destructive`;
const DONE = `${PANEL} arrive border-success/25 bg-success-soft text-success`;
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

export function FormNotice({ answer, className, children }: { answer: FormAnswer; className?: string; children?: React.ReactNode }) {
  const n = useAnswerCount(answer);
  const id = useId();
  const fields = answer.error && answer.fields ? Object.entries(answer.fields) : [];
  useEffect(() => {
    const names = answer.error && answer.fields ? Object.keys(answer.fields) : [];
    const form = names.length ? document.getElementById(id)?.closest("form") : null;
    if (form) firstInvalid(form, names)?.focus();
  }, [answer, id]);
  if (!answer.error && !answer.ok) return null;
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
        <p key={`e${n}`} id={id} role="alert" data-slot="form-error" className={cn(REFUSED, className)}>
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
