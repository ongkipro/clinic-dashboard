"use client";
// The owner's column of sections is taller than most screens. It shows every section and scrolls with the page, not in a box of its own that
// hides the last ones: it stops when its end is in view, and a column that fits stays under the header as in SettingsFrame.
import { useEffect, useRef } from "react";

export function WholeColumn() {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const nav = here.current?.closest('[data-slot="settings-frame"]')?.querySelector("nav");
    if (!nav) return;
    nav.style.maxHeight = "none";
    const size = new ResizeObserver(() => { nav.style.top = `min(72px, calc(100dvh - ${nav.offsetHeight + 12}px))`; });
    size.observe(nav);
    return () => size.disconnect();
  }, []);
  return <span ref={here} hidden />;
}
