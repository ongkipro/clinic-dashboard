"use client";
// The header's Menu stays a native disclosure (it opens without JavaScript). With it, Escape, a tap outside and focus leaving the menu close it,
// so it never lies over the page a visitor is moving through.
import { useEffect, useRef, type ReactNode } from "react";

export function MenuBox({ className, children }: { className: string; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (e: Event) => {
      const el = box.current;
      if (el?.open && e.target instanceof Node && !el.contains(e.target)) el.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      const el = box.current;
      if (e.key !== "Escape" || !el?.open) return;
      el.open = false;
      el.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  return <details ref={box} className={className}>{children}</details>;
}
