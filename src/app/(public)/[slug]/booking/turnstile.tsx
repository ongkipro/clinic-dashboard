"use client";
// G-07 (DEC-138 (5), SEC-12): Cloudflare Turnstile on booking step 3, rendered explicitly after hydration so React
// never reconciles the widget's injected nodes (an implicit render before hydration is a mismatch that React discards).
// turnstile.render() appends the hidden `cf-turnstile-response` input inside this div, which sits inside the plain
// step 3 <form>, so the form still submits as an ordinary POST; the OTP route verifies the token server-side.
// The loader comes from the host the booking CSP admits (script-src/frame-src https://challenges.cloudflare.com).
import { useEffect, useRef } from "react";

type Turnstile = { render(el: HTMLElement, opts: Record<string, unknown>): string | undefined; remove(id: string): void };
const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if ((window as { turnstile?: Turnstile }).turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("turnstile_load_failed"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function TurnstileWidget({ siteKey }: { siteKey: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | undefined;
    let live = true;
    loadTurnstile()
      .then(() => {
        const ts = (window as { turnstile?: Turnstile }).turnstile;
        if (live && ref.current && ts) {
          id = ts.render(ref.current, { sitekey: siteKey, language: "id", theme: "light", size: "flexible" });
        }
      })
      .catch(() => undefined); // no token -> the OTP route answers with the step 3 verification message
    return () => {
      live = false;
      const ts = (window as { turnstile?: Turnstile }).turnstile;
      if (id && ts) ts.remove(id);
    };
  }, [siteKey]);
  // React renders this div empty and never touches its children afterwards; only Turnstile writes into it.
  return <div ref={ref} data-turnstile="" className="min-h-[65px] min-w-0" />;
}
