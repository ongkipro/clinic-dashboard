// What was typed in a money form survives its refusal. React resets the uncontrolled fields of a form after every action, and a refusal
// of the database moves n, so the keyed form mounts again: a part payment then stood at the full remainder again and an emptied
// "Uang diterima" was sent as exact. The values live in the component that owns the form, outside the keyed <form>; a success clears them.
import { type ChangeEvent, useCallback, useRef, useState } from "react";

export function useKept(s: { ok?: string }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [seen, setSeen] = useState(s);
  if (s !== seen) {
    setSeen(s);
    if (s.ok) setTyped({});
  }
  // initial: shown until the field is edited, so it follows the page (the remainder after a payment). ids: a kept choice that left the
  // list (another person took it) falls back to initial.
  return (field: string, initial = "", ids?: { id: string }[]) => {
    const v = typed[field];
    return {
      value: v === undefined || (ids && !ids.some((x) => x.id === v)) ? initial : v,
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        const next = e.target.value; // read now: the event's target is not promised to an updater that runs later
        setTyped((x) => ({ ...x, [field]: next }));
      },
    };
  };
}

/** The same for the choices of CardFields: the next payment starts without a kind of card. */
export function useKeptCard(s: { ok?: string }) {
  const card = useState<Record<string, string>>({});
  const [seen, setSeen] = useState(s);
  if (s !== seen) {
    setSeen(s);
    if (s.ok) card[1]({});
  }
  return card;
}

// A form that opens in the place of its button: the pressed button is gone, so focus goes to the form's first field, and back to the button
// when the form is put away. `form` and `button` are ref callbacks; a remount after an answer moves nothing.
export function useOpener() {
  const [open, setOpen] = useState(false);
  const moved = useRef(false);
  const toggle = useCallback((to: boolean) => { moved.current = true; setOpen(to); }, []);
  const form = useCallback((el: HTMLElement | null) => {
    if (!el || !moved.current) return;
    moved.current = false;
    el.querySelector<HTMLElement>("input:not([type=hidden], [tabindex='-1']), textarea, button")?.focus();
  }, []);
  const button = useCallback((el: HTMLButtonElement | null) => {
    if (!el || !moved.current) return;
    moved.current = false;
    el.focus();
  }, []);
  return { open, toggle, form, button };
}
