"use client";
// The focus of a form that opens in place of its button: to the first field, and back to the button when it closes and the focus was lost with it. Sheets and
// dialogs do this themselves.
import { type RefObject, useEffect, useRef } from "react";

const FIELD = "input:not([type=hidden]):not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)";

export function useOpenFocus<F extends HTMLElement = HTMLFormElement>(open: boolean): { form: RefObject<F | null>; opener: RefObject<HTMLButtonElement | null> } {
  const form = useRef<F>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected) return; // somebody is elsewhere already (a notice, another field)
    (open ? form.current?.querySelector<HTMLElement>(FIELD) : opener.current)?.focus();
  }, [open]);
  return { form, opener };
}
