"use client";
// Two-step submit for an irreversible money write (HYG-AUDIT-39 W7; the VoidForm open → confirm pattern, inside an already filled form):
// the first press only asks, naming the amount, month or destination read from the form as filled; "Ya, …" submits; Batal goes back
// (Kembali beside "Ya, Batalkan …", so two buttons never both say cancel).
// The form's remount after an answer (key n) closes the question again, and so does the form's reset after an answer that keeps n
// (HYG-AUDIT-95: a refusal before the database call keeps the key, so the form no longer remounts); focus returns to the first button.
// - Step 1 is the form's default (submit) button whose activation is cancelled, so Enter in a field opens the question instead of
//   posting (a form with one text field and no submit button submits on Enter: HTML implicit submission, REVIEW-W7 B1).
// - Any typed edit while the question is open closes it, and "Ya" re-reads the form first, so it never posts values other than the ones
//   it named (REVIEW-W7 M1).
// - Batal returns focus to the step-1 button (REVIEW-W7 m2).
// - An `ask` that returns null asks nothing: the press posts at once, so the server's refusal shows instead of a question that can only end
//   in that refusal (HYG-AUDIT-42 REVIEW-W8 m2: an empty Pendampingan selection).
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import "../../../components/ui/layer-press";

type Variant = ComponentProps<typeof Button>["variant"];
export function ConfirmSubmit({ label, ask, pending, variant = "destructive", name, value, ariaLabel }: {
  label: string; ask: string | ((f: FormData) => string | null); pending: boolean; variant?: Variant; name?: string; value?: string;
  /** Accessible name for the step-1 button when its visible label repeats in a list (e.g. "Hapus libur 25 Des"). */ ariaLabel?: string;
}) {
  const [q, setQ] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (q === null) {
      if (back.current) first.current?.focus();
      back.current = false;
      return;
    }
    const form = box.current?.closest("form");
    if (!form) return;
    const close = () => setQ(null);
    // React resets the form after every action answer, firing only `reset` (the fields return to their defaults). Focus goes back
    // to the first button only from the question (or from nowhere): a user who moved on while it was pending keeps their place.
    const answered = () => {
      const a = document.activeElement;
      back.current = !a || a === document.body || !!box.current?.contains(a);
      setQ(null);
    };
    form.addEventListener("input", close);
    form.addEventListener("change", close);
    form.addEventListener("reset", answered);
    return () => { form.removeEventListener("input", close); form.removeEventListener("change", close); form.removeEventListener("reset", answered); };
  }, [q]);
  if (q === null) {
    return (
      <Button ref={first} type="submit" variant={variant} className="justify-self-start [td_&]:justify-self-auto [td_&]:whitespace-nowrap" aria-label={ariaLabel}
        onClick={(e) => {
          const f = e.currentTarget.form;
          if (f && !f.noValidate && !f.checkValidity()) return; // the browser points at the empty field; no question about figures nobody typed
          const now = typeof ask === "string" ? ask : ask(f ? new FormData(f) : new FormData());
          if (now === null) return;
          e.preventDefault();
          setQ(now);
        }}>
        {label}
      </Button>
    );
  }
  return (
    // overlay-fade with a role: layer-press.ts sees the question arrive, so the second half of a double press never lands on "Ya"
    // In a table the question asks for 16rem at most, however long its sentence: the other columns keep their width.
    <div ref={box} role="group" aria-label="Konfirmasi" className="overlay-fade text-left [td_&]:w-0 [td_&]:min-w-[max(100%,16rem)] grid min-w-0 gap-2 rounded-lg border border-border bg-muted/40 p-3">
      <p role="alert" className="m-0 font-medium text-foreground [overflow-wrap:anywhere]">{q}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        {/* Pickers (line combobox, month calendar, segmented method) set hidden inputs without input/change events, so the question
            is read again on "Ya": if the form no longer says what was asked, show the new question instead of posting (REVIEW-W7 M1 r2). */}
        <Button type="submit" variant={variant} name={name} value={value} aria-disabled={pending}
          onClick={(e) => {
            if (typeof ask === "string") return;
            const f = e.currentTarget.form;
            const now = ask(f ? new FormData(f) : new FormData());
            if (now !== q) { e.preventDefault(); setQ(now); }
          }}>{`Ya, ${label}`}</Button>
        {/* Focus lands on the safe choice when the question opens (the pressed button is gone). */}
        <Button type="button" variant="outline" autoFocus onClick={() => { back.current = true; setQ(null); }}>{label.startsWith("Batalkan") ? "Kembali" : "Batal"}</Button>
      </div>
    </div>
  );
}
