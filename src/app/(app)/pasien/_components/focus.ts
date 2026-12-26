"use client";
import { useEffect, useRef } from "react";

/** Keeps the keyboard's place when a pressed button is replaced by what it opened, or a form mounts again after its answer. When `stamp`
 *  changes and nothing on the page has the focus, it goes to [data-focus] in the box, else to the form (give it tabIndex -1), else to the
 *  first button. Put the ref on a div or on the form itself. */
export function useFocusBack(stamp: string | number) {
  const box = useRef<HTMLDivElement & HTMLFormElement>(null);
  const was = useRef(stamp);
  useEffect(() => {
    if (was.current === stamp) return;
    was.current = stamp;
    const el: HTMLElement | null = box.current;
    if (!el || (document.activeElement && document.activeElement !== document.body)) return;
    const form = el.matches("form") ? el : el.querySelector<HTMLElement>("form[tabindex]");
    (el.querySelector<HTMLElement>("[data-focus]") ?? form ?? el.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [stamp]);
  return box;
}
