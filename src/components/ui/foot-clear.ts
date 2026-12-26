// A foot that stays in view (SheetButtons, the foot of an examination) covers what scrolls under it. The browser brings a focused field only to the
// edge of the scrolling box, which is behind the foot; this brings the whole field, with its message, above it.
const FOOT = '[data-slot="sheet-foot"]';
const GAP = 8;

/** How far to scroll so that `field` stands above a foot that begins at `foot`; its upper edge stays below `top`. Pure. */
export const underFoot = (field: { top: number; bottom: number }, foot: number, top: number): number =>
  Math.max(0, Math.min(field.bottom + GAP - foot, field.top - top - GAP));

export function clearOfFoot(el: Element) {
  const field = el.closest('[data-slot="field"]') ?? el;
  for (const foot of document.querySelectorAll(FOOT)) {
    if (foot.contains(el) || getComputedStyle(foot).position !== "sticky") continue;
    let box = foot.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const scroller = box ?? document.scrollingElement;
    if (!scroller?.contains(el)) continue;
    const by = underFoot(field.getBoundingClientRect(), foot.getBoundingClientRect().top, box ? box.getBoundingClientRect().top : 0);
    if (by > 0) scroller.scrollBy({ top: by, behavior: "instant" });
  }
}
