"use client";
// A native <details> menu (no inline style, works before hydration) that also closes on Escape, on a press outside, when the focus
// leaves it, and after a link in it is followed.
import { useEffect, useRef } from "react";

export function DetailsMenu({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const press = (e: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("pointerdown", press);
    return () => document.removeEventListener("pointerdown", press);
  }, []);
  return (
    <details
      ref={ref}
      className={className}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !ref.current?.open) return;
        e.stopPropagation();
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }}
      onBlur={(e) => {
        if (ref.current && e.relatedTarget && !ref.current.contains(e.relatedTarget)) ref.current.open = false;
      }}
      onClick={(e) => {
        if (ref.current && (e.target as Element).closest("a")) ref.current.open = false;
      }}
    >
      {children}
    </details>
  );
}
