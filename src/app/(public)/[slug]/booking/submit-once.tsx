"use client";
// HYG-AUDIT-48: a double tap on "Kirim Kode" posted twice, minting two intents and sending two codes, and the cookie kept only the
// second, so the first code to arrive was refused. The plain POST form stays (it works without JavaScript); after hydration the
// form's first accepted submit locks it, so a second tap is dropped. A page restored from the back/forward cache unlocks again.
import { useEffect, useRef, useState } from "react";

export function SubmitOnce({ label, busy, className }: { label: string; busy: string; className: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    let locked = false;
    // "submit" fires only after the browser's own validation passed, so a refused required field never locks the form.
    const onSubmit = (e: SubmitEvent) => {
      if (locked) {
        e.preventDefault();
        return;
      }
      locked = true;
      setSent(true);
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        locked = false;
        setSent(false);
      }
    };
    form.addEventListener("submit", onSubmit);
    window.addEventListener("pageshow", onShow);
    return () => {
      form.removeEventListener("submit", onSubmit);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  return (
    <button ref={ref} type="submit" aria-disabled={sent || undefined} aria-busy={sent || undefined} className={className}>
      {sent ? busy : label}
    </button>
  );
}
