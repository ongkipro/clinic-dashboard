// Two presses in the same moment send one request, for every form with a Button, a SubmitButton or a ConfirmSubmit, also with a raw submit button.
// A button learns from the next picture that its form is sending; the second half of a double press can come before it, so the form itself is
// held from the first `submit` on: until the end of that task, and while a form action runs until its answer (useHeldWhile). After the answer,
// a refusal too, the form sends again. The idempotency key stays the second wall, on the server (lib/command.ts).
import { type RefObject, useLayoutEffect } from "react";

const pressed = new WeakSet<object>();
const running = new WeakMap<object, number>(); // how many parts of the form say that it runs

const goesOn = new WeakSet<object>();
/** Sends a form whose own `onSubmit` stopped the press to ask the server something first. The form still counts as sending then (React marks it from
 *  the action asked inside `onSubmit`), but this is the same press going on, no second one. */
export function sendOn(form: { requestSubmit(): void }) {
  goesOn.add(form);
  try { form.requestSubmit(); } finally { goesOn.delete(form); }
}

/** Whether this submit may go out. The first one takes the form. */
export function maySend(form: object): boolean {
  if (!goesOn.delete(form) && (pressed.has(form) || running.has(form))) return false;
  pressed.add(form);
  setTimeout(() => pressed.delete(form));
  return true;
}

/** The form is taken while its action runs. Returns the release. */
export function hold(form: object): () => void {
  running.set(form, (running.get(form) ?? 0) + 1);
  return () => {
    const left = (running.get(form) ?? 1) - 1;
    if (left > 0) running.set(form, left);
    else running.delete(form);
  };
}

/** For a part inside a form that knows whether the form's action runs (useFormStatus). */
export function useHeldWhile(pending: boolean, part: RefObject<HTMLButtonElement | HTMLInputElement | null>) {
  useLayoutEffect(() => {
    const form = pending ? part.current?.form : null;
    return form ? hold(form) : undefined;
  }, [pending, part]);
}

// On the window: before React, which listens at the document.
if (typeof window !== "undefined") {
  window.addEventListener("submit", (e) => {
    if (!e.target || maySend(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
