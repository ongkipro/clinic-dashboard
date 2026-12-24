"use client";
// The row under LinkTabs and DetailPage's jump links. Where it is one row that scrolls sideways, the chosen item is brought into view and
// the side that hides more items fades out (data-more = "start" | "end" | "both"): a tab track (`track`) at every width, any other row on a
// phone only, from 700 px it wraps.
import { cn } from "cn";
import { useEffect, useRef } from "react";

const PHONE = "max-[699px]:w-full max-[699px]:flex-nowrap max-[699px]:overflow-x-auto max-[699px]:*:shrink-0";
const FADE =
  "max-[699px]:data-[more=end]:[mask-image:linear-gradient(to_right,#000_calc(100%_-_40px),transparent)] max-[699px]:data-[more=start]:[mask-image:linear-gradient(to_left,#000_calc(100%_-_40px),transparent)] max-[699px]:data-[more=both]:[mask-image:linear-gradient(to_right,transparent,#000_40px,#000_calc(100%_-_40px),transparent)]";

const TRACK = "flex-nowrap overflow-x-auto scroll-px-[40px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden *:shrink-0";
const TRACK_FADE =
  "data-[more=end]:[mask-image:linear-gradient(to_right,#000_calc(100%_-_40px),transparent)] data-[more=start]:[mask-image:linear-gradient(to_left,#000_calc(100%_-_40px),transparent)] data-[more=both]:[mask-image:linear-gradient(to_right,transparent,#000_40px,#000_calc(100%_-_40px),transparent)]";

// current: names the chosen item; the row scrolls to [aria-current] again only when it or a width changes, never under the user's finger.
export function TabRow({ as: Root = "nav", current, track, className, ...props }: { as?: "div" | "nav"; current?: string; track?: boolean } & React.HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const show = () => {
      const chosen = row.querySelector("[aria-current]")?.getBoundingClientRect();
      if (!chosen || row.scrollWidth <= row.clientWidth) return;
      const box = row.getBoundingClientRect();
      const fade = 40; // as in FADE, and in px: with 200 % text a wider one would cover the chosen tab
      row.scrollLeft += chosen.left - box.left - Math.max(fade, (box.width - chosen.width) / 2);
    };
    const mark = () => {
      const start = row.scrollLeft > 1;
      const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
      if (start || end) row.dataset.more = start && end ? "both" : start ? "start" : "end";
      else delete row.dataset.more;
    };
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
  return <Root ref={ref as React.Ref<never>} className={cn(track ? [TRACK, TRACK_FADE] : [PHONE, FADE], className)} {...props} />;
}
