"use client";
// A layer the browser opens itself (popover="auto"): from a button with popoverTarget, on top of the page, closed by Escape and by a press outside. It
// works before the scripts and needs no style attribute or style element, so it is the drawer and the menu of the console (strict CSP).
import { useRef } from "react";
import "./layer-press";

/** `label`: names a layer that is more than the menu of its button. A followed link closes it. */
export function PopLayer({ id, label, className, children }: { id: string; label?: string; className?: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} id={id} popover="auto" role={label ? "dialog" : undefined} aria-label={label} className={className} onClick={(e) => { if ((e.target as Element).closest("a[href]")) box.current?.hidePopover(); }}>
      {children}
    </div>
  );
}
