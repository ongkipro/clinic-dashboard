"use client";
// The submit button of a form action (system review L-UX4-D §3.1): while its form is pending, or while the caller passes
// aria-disabled, it stays focusable but submits nothing. The Button's pointer-events-none stops only the mouse, so the click a key
// makes (Enter or Space on it, Enter in an input of its form) is cancelled here. While pending, the pressed button says what runs:
// aria-busy and `pendingLabel` ("Menyimpan…"; money "Memproses…").
// It reads its own form's status (useFormStatus), so it must sit inside that <form>; a form submitted from onSubmit with
// startTransition is not a form action and keeps its own pending label.
import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./button";
import { Working } from "./button-element";

type Status = { pending: boolean; data: FormData | null; action: unknown };

/** Whether this button's press is the pending submit. React builds the pending FormData with the pressed button (new FormData(form,
 *  submitter)), so a named button finds its own name and value there; a button with its own formAction is left out of that data and
 *  its function is the pending action instead. An unnamed button cannot tell presses apart: it shows the pending state for any submit
 *  of its form, so a form with two submit buttons names them. */
export function pressedHere(status: Status, button: { name?: string; value?: unknown; formAction?: unknown }): boolean {
  if (!status.pending) return false;
  if (typeof button.formAction === "function") return status.action === button.formAction;
  if (!button.name) return true;
  return status.data?.getAll(button.name).includes(String(button.value ?? "")) ?? false;
}

export function SubmitButton({ pendingLabel = "Menyimpan…", children, onClick, "aria-disabled": ariaDisabled, ...props }:
  React.ComponentProps<typeof Button> & { pendingLabel?: string }) {
  const status = useFormStatus();
  const busy = pressedHere(status, props);
  const off = status.pending || ariaDisabled === true || ariaDisabled === "true";
  return (
    <Button type="submit" {...props} aria-disabled={off || undefined} aria-busy={status.pending ? busy : undefined}
      onClick={(e) => {
        if (off) e.preventDefault();
        else onClick?.(e);
      }}>
      {busy ? pendingLabel : children}
    </Button>
  );
}

/** How long a result stands where the press was (--t-hold): a double press ends on it and never on what comes next. */
export const HOLD_MS = 1600;
const told = new WeakSet<object>(); // answers whose result was shown: a form that is opened again does not say it twice

/** Whether the result of `answer` stands now. `hold` starts the time again: call it for every press on the result. */
export function useResult(answer: { ok?: string }): { on: boolean; hold: () => void } {
  const [over, setOver] = useState<object | null>(() => (told.has(answer) ? answer : null));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const on = Boolean(answer.ok) && over !== answer;
  const hold = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      told.add(answer);
      setOver(answer);
    }, HOLD_MS);
  }, [answer]);
  useEffect(() => {
    if (!on) return;
    hold();
    return () => clearTimeout(timer.current);
  }, [on, hold]);
  return { on, hold };
}

/** A SubmitButton that says its result (`said`) in the same box for a moment after a successful `answer`, and is a button again then. It
 *  keeps the focus. The words are read from the form's own notice, so nothing is announced twice. */
export function AnsweredButton({ answer, said = "Tersimpan", children, ...props }: React.ComponentProps<typeof SubmitButton> & { answer: { ok?: string }; said?: string }) {
  const { on, hold } = useResult(answer);
  if (!on) return <SubmitButton {...props}>{children}</SubmitButton>;
  return <SubmitButton {...props} variant="said" aria-disabled onClickCapture={hold}><Working mark={<Check aria-hidden="true" />}>{said}</Working></SubmitButton>;
}
