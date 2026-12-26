/** Calls `back` when `form` goes back to its defaults, not when its own onReset kept what was typed (preventDefault). React hears a reset at
 *  the document, after every listener on the form itself, so this one listens on the window, after React. Returns the clean-up. */
export function onFormReset(form: HTMLFormElement, back: () => void): () => void {
  const heard = (e: Event) => {
    if (e.target === form && !e.defaultPrevented) back();
  };
  window.addEventListener("reset", heard);
  return () => window.removeEventListener("reset", heard);
}
