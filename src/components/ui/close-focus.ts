// Radix gives the focus back to the button of a list about 150 ms after a choice, when the list has faded. Whoever pressed the next field by
// then lost the letters typed after that, and they opened the list again and changed the choice. So: not when the person is elsewhere already.
/** A dialog around the list takes a lost focus itself (tabindex -1): that is not a field somebody went to. */
export function isElsewhere(active: Element | null, content: Element | null, body: Element): boolean {
  return active !== null && active !== body && active !== body.parentElement && active.getAttribute("tabindex") !== "-1" && !content?.contains(active);
}
export const closeFocus = (own?: (e: Event) => void) => (e: Event) => {
  if (isElsewhere(document.activeElement, e.currentTarget as Element | null, document.body)) e.preventDefault();
  else own?.(e);
};
