"use client";
// A link such as /kasir/paket-saldo/…#dp: the part it names streams in after the router and the browser looked for it, so the page stayed at its top. This waits until the part is there and goes
// to it. Not once the reader has scrolled, pressed or typed, and not when the browser already went there. Renders nothing.
import { usePathname } from "next/navigation";
import { useEffect } from "react";

const WAIT_MS = 10_000;
const HANDS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

export function HashTarget() {
  const path = usePathname();
  useEffect(() => {
    let id = "";
    try { id = decodeURIComponent(window.location.hash.slice(1)); } catch { return; } // a malformed escape is no anchor
    if (!id) return;
    const go = () => {
      const at = document.getElementById(id);
      if (!at || at.getClientRects().length === 0) return; // not there yet, or streamed but not shown
      stop();
      if (window.scrollY === 0) at.scrollIntoView();
    };
    const seen = new MutationObserver(go);
    const timer = setTimeout(() => stop(), WAIT_MS);
    const stop = () => { seen.disconnect(); clearTimeout(timer); for (const h of HANDS) window.removeEventListener(h, stop); };
    for (const h of HANDS) window.addEventListener(h, stop, { passive: true });
    seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style"] });
    go();
    return stop;
  }, [path]);
  return null;
}
