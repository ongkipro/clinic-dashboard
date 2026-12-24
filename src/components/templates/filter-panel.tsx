"use client";
// The <details> of FilterFields. It works before this script runs; the script lets the panel leave as it came, moves the focus in and back,
// and closes on Escape, on a press beside it and when the focus goes elsewhere. A button that stands far to the right (it follows the search
// field and the branch) opens a panel moved to the left by what would not fit in the window (--shift, before it is drawn).
import { useEffect, useRef } from "react";
import "../ui/layer-press";
import { SheetHandle, useSheetDrag } from "../ui/picker-sheet";

export function FilterPanel({ className, summaryClass, panelClass, label, children }: {
  className: string; summaryClass: string; panelClass: string; label: React.ReactNode; children: React.ReactNode;
}) {
  const box = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const byKey = useRef(false);
  const shut = (back: boolean) => {
    const p = panel.current;
    if (!p || !box.current?.open || p.dataset.state === "closed") return;
    if (back) box.current.querySelector("summary")?.focus({ preventScroll: true });
    p.dataset.state = "closed";
    box.current.dataset.leaving = ""; // the scrim, a part of <summary>, goes at once
    void Promise.allSettled(p.getAnimations().map((a) => a.finished)).then(() => {
      if (p.dataset.state !== "closed" || !box.current) return; // opened again meanwhile
      box.current.open = false;
      delete box.current.dataset.leaving;
      p.style.translate = "";
    });
  };
  // 20rem and 6rem: the width the panel has in list-toolbar.tsx; it keeps 16 px from the edge
  const place = () => {
    const d = box.current;
    if (!d) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const wide = document.documentElement.clientWidth;
    d.style.setProperty("--shift", `${Math.min(0, wide - 16 - Math.min(20 * rem, wide - 6 * rem) - d.getBoundingClientRect().left)}px`);
  };
  useEffect(() => {
    const turned = () => box.current?.open && place();
    window.addEventListener("resize", turned);
    return () => window.removeEventListener("resize", turned);
  }, []);
  const drag = useSheetDrag(() => shut(true));
  return (
    <details
      ref={box}
      className={className}
      onToggle={(e) => {
        const p = panel.current;
        if (!p || e.target !== e.currentTarget || !e.currentTarget.open) return;
        p.dataset.state = "open"; // opened by the browser itself (find in page)
        const first = byKey.current ? p.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button") : null;
        (first ?? p).focus({ preventScroll: true });
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || !box.current?.open) return; // a list open inside the panel closes first
        e.preventDefault();
        e.stopPropagation();
        shut(true);
      }}
      onBlur={(e) => {
        const to = e.relatedTarget;
        if (to && !box.current?.contains(to) && !to.closest('[data-radix-popper-content-wrapper], [role="dialog"]')) shut(false);
      }}
    >
      <summary
        className={summaryClass}
        onClick={(e) => {
          const p = panel.current;
          if (!p) return;
          if (e.detail > 1) return e.preventDefault(); // the second half of a double press
          byKey.current = e.detail === 0;
          if (box.current?.open && p.dataset.state !== "closed") {
            e.preventDefault();
            shut(true);
            return;
          }
          if (box.current?.open) e.preventDefault(); // still leaving: it comes back
          place();
          p.dataset.state = "open";
          p.style.translate = "";
          delete box.current?.dataset.leaving;
        }}
      >
        {label}
      </summary>
      <div ref={panel} role="group" aria-label="Filter" tabIndex={-1} className={panelClass}>
        <div {...drag} className="-mx-4 -mt-4 touch-none pb-1 min-[700px]:hidden"><SheetHandle /></div>
        {children}
      </div>
    </details>
  );
}
