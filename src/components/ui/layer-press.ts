// What every layer that opens or closes needs from the press that did it, and from a turned screen. Imported by the parts, once per page.
// 1. A double press never reaches a new control in the same place: for 450 ms after a press, or after a layer opened or closed, one at the
//    same place that would meet something else is held back (and so is one on the scrim of a layer just opened, which would close it). The
//    same control again, and a press anywhere else, are answered at once. The second press on what opens or folds something (aria-expanded,
//    <summary>) belongs to the first too, else a double press would open and close it.
// 2. The answer of a sent form may put another control where the press was: the next step of the row, or the same button of the next patient.
//    That one rests for the time a result stands (data-rest, dimmed in styles/layer.css), for the pointer and for Enter.
// 3. A wide sheet unfolds from the pressed control (.overlay-sheet in styles/layer.css).
// 4. With no keyboard on the screen a vaul sheet has the height of its CSS. While a field has the focus, vaul writes a height in pixels at
//    every change of the screen, so a tablet turned with a sheet open kept the short height of the other way round.
const PAUSE = 450;
const REST = 1600; // --t-hold
// Every opening and closing is a @keyframes, so the layers announce themselves. Not a tooltip and not a notice: no press opens those.
const LAYER = ".overlay-menu, .overlay-panel, .overlay-sheet, .overlay-bottom, .overlay-drawer, .overlay-fade[role], [data-vaul-drawer]";
const CONTROL = 'button, a, summary, label, [role="button"], [role^="menuitem"], [role="option"]';

type Press = { x: number; y: number; at: number; on: Element; box: DOMRect };
let last: Press | undefined;
let changed = -Infinity;
let held = false;
let resting: { on: Element; until: number } | undefined;
let watch: MutationObserver | undefined;

export const samePlace = (p: Pick<Press, "x" | "y" | "box">, x: number, y: number): boolean => {
  const off = Math.hypot(x - p.x, y - p.y);
  const inside = x >= p.box.left && x <= p.box.right && y >= p.box.top && y <= p.box.bottom;
  return off <= 6 || (inside && off <= 44);
};

const opens = (on: Element) => on.matches("summary, button[aria-expanded]");
const off = (on: Element) => on.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');

function rest(on: Element | undefined) {
  resting?.on.removeAttribute("data-rest");
  resting = on && { on, until: performance.now() + REST };
  if (!on) return;
  const mine = resting, seen = watch;
  on.setAttribute("data-rest", "");
  const end = () => {
    if (resting !== mine || !mine) return;
    const left = mine.until - performance.now();
    if (left > 0) setTimeout(end, left);
    else {
      rest(undefined);
      if (watch === seen) unwatch(); // a change elsewhere on the page, later, is no answer to that press
    }
  };
  end();
}

// A form was sent by this button: whatever control comes to its place, or takes its element with other words, rests. Until the next press.
function watchPlace(button: Element, x: number, y: number) {
  const words = button.textContent;
  let frame = 0;
  watch = new MutationObserver(() => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (!watch || (button.isConnected && (button.textContent === words || off(button)))) return;
      const now = document.elementFromPoint(x, y)?.closest(CONTROL);
      if (now?.matches('[data-variant="said"]')) return unwatch(); // the result stands there for that time already
      if (now && now !== resting?.on && !off(now)) rest(now);
    });
  });
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
}
const unwatch = () => {
  watch?.disconnect();
  watch = undefined;
};

if (typeof window !== "undefined") {
  const stop = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("animationstart", (e) => {
    if (!(e.target instanceof HTMLElement) || !e.target.matches(LAYER)) return;
    changed = performance.now();
    e.target.inert = e.target.dataset.state === "closed"; // while it leaves, Enter reaches nothing in it either
  }, true);
  window.addEventListener("pointerdown", (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const now = performance.now();
    const on = target.closest(CONTROL) ?? target;
    const again = !!last && samePlace(last, e.clientX, e.clientY);
    // The layer may not have been painted yet when the second press comes, hence the time of the first one too.
    const twice = !!last && on === last.on && opens(on) && now - last.at < PAUSE;
    held = resting?.on === on || (!!last && ((again && (twice || (on !== last.on && now - Math.max(changed, last.at) < PAUSE))) || (now - changed < PAUSE && !!target.closest(".overlay-scrim"))));
    if (held) {
      changed = now; // each further press starts the pause again
      if (twice && last) last.at = now;
      if (resting) resting.until = Math.max(resting.until, now + PAUSE);
      stop(e);
      return;
    }
    last = { x: e.clientX, y: e.clientY, at: now, on, box: target.closest(CONTROL) ? on.getBoundingClientRect() : new DOMRect(e.clientX, e.clientY, 0, 0) };
    unwatch();
  }, true);
  window.addEventListener("submit", (e) => {
    const by = e.submitter;
    if (!by) return;
    unwatch();
    const b = by.getBoundingClientRect();
    if (last?.on === by) watchPlace(by, last.x, last.y);
    else watchPlace(by, b.x + b.width / 2, b.y + b.height / 2); // Enter
  }, true);
  for (const type of ["pointerup", "mousedown", "mouseup", "click"])
    // detail 0: a click from the keyboard or from a script belongs to no press
    window.addEventListener(type, (e) => { if (held && !(type === "click" && (e as MouseEvent).detail === 0)) stop(e); }, true);
  // A press on the scrim of a question does nothing, so it does not take the focus from "Batal" either.
  window.addEventListener("mousedown", (e) => { if (e.target instanceof Element && e.target.matches(".overlay-scrim")) e.preventDefault(); }, true);
  // Enter kept down on a button may not press the first row of what it opened.
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (resting && resting.on === document.activeElement) return stop(e);
    if (!e.repeat || performance.now() - changed >= PAUSE) return;
    changed = performance.now();
    stop(e);
  }, true);
  const view = window.visualViewport;
  // A frame later, and before it is painted: vaul listens to the same event.
  view?.addEventListener("resize", () => requestAnimationFrame(() => {
    if (view.height < window.innerHeight - 60) return; // a keyboard: 60 px is vaul's own limit
    for (const sheet of document.querySelectorAll<HTMLElement>("[data-vaul-drawer]")) {
      sheet.style.height = "";
      sheet.style.bottom = "";
    }
  }));
}

/** As the `ref` of a wide sheet: the insets of the pressed control's box, seen from the sheet. Without a recent press the CSS has its own start. */
export function unfoldFrom(sheet: HTMLElement | null) {
  if (!sheet) return;
  const focus = document.activeElement;
  const from = last && performance.now() - last.at < 1000 ? last.box : focus && focus !== document.body ? focus.getBoundingClientRect() : null;
  if (!from) return;
  const to = sheet.getBoundingClientRect();
  const left = Math.min(to.width - 64, Math.max(0, from.left - to.left)); // at least 64 px of the sheet's own width
  const right = Math.min(to.width, Math.max(left + 64, from.right - to.left));
  const set = (side: string, px: number) => sheet.style.setProperty(`--from-${side}`, `${Math.round(Math.max(0, px))}px`);
  set("left", left);
  set("right", to.width - right);
  set("top", Math.min(to.height - 44, from.top - to.top));
  set("bottom", Math.min(to.height - 44, to.bottom - from.bottom));
}
