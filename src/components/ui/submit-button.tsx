"use client";
// The submit button of a form action (system review L-UX4-D §3.1): while its form is pending it is aria-disabled (still focusable;
// a press then does nothing) and the pressed button says what runs: aria-busy and `pendingLabel` ("Menyimpan…"; money "Memproses…").
// It reads its own form's status (useFormStatus), so it must sit inside that <form>; a form submitted from onSubmit with
// startTransition is not a form action and keeps its own pending label.
import { useFormStatus } from "react-dom";
import { Button } from "./button";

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
  return (
    <Button type="submit" {...props} aria-disabled={status.pending || ariaDisabled || undefined} aria-busy={busy || undefined}
      onClick={(e) => {
        if (status.pending) e.preventDefault(); // one submit at a time: Enter or a second press while the first runs
        else onClick?.(e);
      }}>
      {busy ? pendingLabel : children}
    </Button>
  );
}
