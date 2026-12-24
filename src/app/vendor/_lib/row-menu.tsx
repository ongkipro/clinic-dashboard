"use client";
// The "..." menu of a list row. A native popover: it opens in the top layer, so the table's scroll box never cuts it, and the browser
// closes it on Escape and on a press outside. It is placed through the CSSOM (allowed by the strict CSP; no style attribute in the markup).
import { MoreHorizontal } from "lucide-react";
import { useId, useRef } from "react";
import s from "./console.module.css";

export function RowMenu({ label, autoFocus, children }: { label: string; autoFocus?: boolean; children: React.ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => menu.current?.hidePopover();
  return (
    <>
      <button ref={button} type="button" className={s.iconBtn} aria-label={label} popoverTarget={id} autoFocus={autoFocus}>
        <MoreHorizontal aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        className={s.rowPopup}
        onBeforeToggle={(e) => {
          if (e.newState !== "open" || !button.current || !menu.current) return;
          const at = button.current.getBoundingClientRect();
          const root = document.documentElement;
          // lazy: 160 px is room for two rows; measure the menu when it gets more
          const up = at.bottom + 160 > root.clientHeight && at.top > 160;
          menu.current.style.right = `${root.clientWidth - at.right}px`;
          menu.current.style.top = up ? "auto" : `${at.bottom + 4}px`;
          menu.current.style.bottom = up ? `${root.clientHeight - at.top + 4}px` : "auto";
        }}
        onToggle={(e) => {
          // It stands still while the page moves, so a scroll closes it.
          if (e.newState === "open") window.addEventListener("scroll", close, { once: true, capture: true });
          else window.removeEventListener("scroll", close, { capture: true });
        }}
        onClick={close}
      >
        {children}
      </div>
    </>
  );
}
