"use client";
// The box of Papan: it scrolls both ways inside itself and opens at the present hour. A refresh of the page keeps the place.
import { useLayoutEffect, useRef } from "react";

export function BoardScroll({ label, at, children }: { label: string; /** hours from the top to the present time, null on another day */ at: number | null; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(at);
  useLayoutEffect(() => {
    const e = box.current;
    if (!e || first.current === null) return;
    const lanes = e.querySelector<HTMLElement>("section");
    const hour = parseFloat(getComputedStyle(e.firstElementChild!).getPropertyValue("--h")) * parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (lanes) e.scrollTop = Math.max(0, (first.current - 1) * hour);
  }, []);
  return (
    <div ref={box} role="region" aria-label={label} tabIndex={0} data-slot="board"
      className="max-h-[max(26rem,calc(100dvh-17.5rem))] min-w-0 overflow-auto overscroll-contain rounded-[var(--radius-group)] border border-border bg-card focus-visible:outline-2 focus-visible:outline-ring">
      {children}
    </div>
  );
}
