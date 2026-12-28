"use client";
// The row under LinkTabs. Where it is one row that scrolls sideways, the chosen item is brought into view and
// the side that hides more items fades out (data-more = "start" | "end" | "both"): a tab track (`track`) at every width, any other row on a
// phone only, from 700 px it wraps. With `fold` a track that does not fit becomes that button from 700 px on instead of hiding choices behind a
// sideways scroll (DECIDED-q-ux UX-4); before React has taken over it scrolls, and so it does on a phone unless the chosen name is too long to stand whole
// between the two fades: then it is the button there too, and the button writes that name out.
import { cn } from "cn";
import { useEffect, useLayoutEffect, useRef } from "react";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect; // measured before the first picture, silent on the server

const setGlide = (track: HTMLElement, to: "on" | "off") => track.setAttribute("data-glide", to);
/** The chip of a track with data-glide="off" slides when `at`, its current item, changes, and at no other time (styles/layer.css). */
export function useGlide(track: React.RefObject<HTMLElement | null>, at: string | undefined) {
  const was = useRef(at);
  useIsoLayoutEffect(() => {
    const el = track.current;
    if (!el?.dataset.glide || was.current === at) return;
    was.current = at;
    setGlide(el, "on");
    const end = setTimeout(() => setGlide(el, "off"), 300); // --t-glide and a frame or two
    return () => {
      clearTimeout(end);
      setGlide(el, "off");
    };
  }, [track, at]);
}

const EDGE = 40; // the fade in FADE and TRACK_FADE, in px: with 200 % text a wider one would cover the chosen tab
const PHONE = "max-[699px]:w-full max-[699px]:flex-nowrap max-[699px]:overflow-x-auto max-[699px]:*:shrink-0";
const FADE =
  "max-[699px]:data-[more=end]:[mask-image:linear-gradient(to_right,#000_calc(100%_-_40px),transparent)] max-[699px]:data-[more=start]:[mask-image:linear-gradient(to_left,#000_calc(100%_-_40px),transparent)] max-[699px]:data-[more=both]:[mask-image:linear-gradient(to_right,transparent,#000_40px,#000_calc(100%_-_40px),transparent)]";

const TRACK = "flex-nowrap overflow-x-auto scroll-px-[40px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden *:shrink-0";
export const TRACK_FADE =
  "data-[more=end]:[mask-image:linear-gradient(to_right,#000_calc(100%_-_40px),transparent)] data-[more=start]:[mask-image:linear-gradient(to_left,#000_calc(100%_-_40px),transparent)] data-[more=both]:[mask-image:linear-gradient(to_right,transparent,#000_40px,#000_calc(100%_-_40px),transparent)]";

/** Says on the row itself (data-more) which side hides something, for the fade; ui/table.tsx uses it too. */
export function markMore(row: HTMLElement) {
  const start = row.scrollLeft > 1;
  const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
  if (start || end) row.dataset.more = start && end ? "both" : start ? "start" : "end";
  else delete row.dataset.more;
}

// current: names the chosen item; the row scrolls to [aria-current] again only when it or a width changes, never under the user's finger.
export function TabRow({ as: Root = "nav", current, track, fold, className, ...props }: { as?: "div" | "nav"; current?: string; track?: boolean; fold?: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);
  const canFold = Boolean(fold);
  useGlide(ref, current);
  // The line the track stands on. A folded track is not drawn, so it cannot be measured: it comes back when the line has grown wider than it
  // was and wide enough for the track, and folds again if its neighbours still leave no room.
  useIsoLayoutEffect(() => {
    const row = ref.current;
    const line = canFold ? row?.closest<HTMLElement>('[data-slot="page-header"], [data-slot="list-toolbar"]') ?? row?.closest('[data-slot="second-track"]')?.parentElement ?? row?.parentElement?.parentElement : null;
    if (!row || !line) return;
    const wide = window.matchMedia("(min-width: 700px)");
    let at = 0;
    let needs = 0;
    let form = { wide: false, type: 0 }; // what it was folded for: another kind of window or another text size is measured again
    // The tabs themselves, not scrollWidth: the sliding chip hangs out of the track for a moment when a tab gets narrower (a count that goes).
    const tabs = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(row);
      return (row.lastElementChild?.getBoundingClientRect().right ?? 0) - (row.firstElementChild?.getBoundingClientRect().left ?? 0) + parseFloat(paddingLeft) + parseFloat(paddingRight);
    };
    // On a phone the track scrolls, as long as the chosen tab stands whole between the two fades. A longer name would always be cut.
    const cut = () => {
      const chosen = row.querySelector("[aria-current]")?.getBoundingClientRect().width ?? 0;
      return tabs() > row.clientWidth + 1 && (wide.matches || chosen > row.clientWidth - 2 * EDGE);
    };
    const fit = () => {
      const room = line.clientWidth;
      const type = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (row.dataset.folded !== undefined && (wide.matches !== form.wide || type !== form.type || (room > at && (!wide.matches || room >= needs)))) delete row.dataset.folded;
      if (row.dataset.folded === undefined && row.clientWidth > 0 && cut()) {
        at = room;
        needs = tabs();
        form = { wide: wide.matches, type };
        row.dataset.folded = "";
      }
    };
    fit();
    const sizes = new ResizeObserver(fit);
    for (const e of [line, row, ...row.children]) sizes.observe(e);
    return () => sizes.disconnect();
  }, [canFold, current]);
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const show = () => {
      const chosen = row.querySelector("[aria-current]")?.getBoundingClientRect();
      if (!chosen || row.scrollWidth <= row.clientWidth) return;
      const box = row.getBoundingClientRect();
      const fade = EDGE;
      row.scrollLeft += chosen.left - box.left - Math.max(fade, (box.width - chosen.width) / 2);
    };
    const mark = () => markMore(row);
    // A mouse without a sideways wheel: the wheel moves the row, and the page again once the row is at its end.
    const wheel = (e: WheelEvent) => {
      if (e.deltaX || e.shiftKey || e.ctrlKey || e.deltaMode !== 0) return;
      const from = row.scrollLeft;
      row.scrollLeft += e.deltaY;
      if (row.scrollLeft !== from) e.preventDefault();
    };
    show();
    mark();
    row.addEventListener("scroll", mark, { passive: true });
    row.addEventListener("wheel", wheel, { passive: false });
    const sizes = new ResizeObserver(() => { show(); mark(); }); // a turned phone, or larger text (it widens the items, not the row)
    for (const e of [row, ...row.children]) sizes.observe(e);
    return () => {
      row.removeEventListener("scroll", mark);
      row.removeEventListener("wheel", wheel);
      sizes.disconnect();
    };
  }, [current]);
  const row = <Root ref={ref as React.Ref<never>} data-glide={track ? "off" : undefined} className={cn(track ? [TRACK, TRACK_FADE] : [PHONE, FADE], fold && "data-folded:hidden", className)} {...props} />;
  return fold ? <>{row}<span data-slot="tab-fold" className="hidden max-w-full min-w-0 [[data-folded]+&]:inline-flex max-[699px]:[&>button]:max-w-full max-[699px]:[&>button>.truncate]:text-left max-[699px]:[&>button>.truncate]:whitespace-normal">{fold}</span></> : row;
}
