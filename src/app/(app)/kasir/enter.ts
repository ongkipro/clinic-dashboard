// DECIDED-q-ux UX-9: in a form that takes money Enter goes to the next field, as Tab does, and only the button takes it. Without this the
// browser presses the first submit button from any field, and a payment with the wrong method cannot be corrected at the counter.
// On the last field the focus goes to that button, so amount, Enter, Enter is still the quick way for somebody who sees what the button says.
const FIELD = "input:not([type=hidden]):not(:disabled), textarea:not(:disabled), select:not(:disabled), button[role=combobox]:not(:disabled), [data-slot=form-segmented]"; // the last: a choice such as Jenis kartu, which gives the focus to its own option

export function enterMoves(e: React.KeyboardEvent<HTMLFormElement>): void {
  const at = e.target;
  // A key that stays down does nothing more: it stops at the next field, and it must not press the button that has just got the focus.
  if (e.key === "Enter" && e.repeat) return e.preventDefault();
  if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing || !(at instanceof HTMLInputElement)) return;
  e.preventDefault();
  const form = e.currentTarget;
  const fields = [...form.querySelectorAll<HTMLElement>(FIELD)].filter((x) => x.tabIndex >= 0 && x.offsetParent !== null);
  const next = fields[fields.indexOf(at) + 1] ?? form.querySelector<HTMLElement>("button[type=submit]");
  next?.focus();
  if (next instanceof HTMLInputElement) next.select();
}
