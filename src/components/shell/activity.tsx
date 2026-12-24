"use client";
// The idle lock (IAM-7 120 s, SET-35) is decided on the server, which sees requests but not typing: without this, a form
// that takes longer than the limit to fill in is locked under the person filling it in (HYG-AUDIT-120).
// Real input is reported at once, then at most every ACTIVITY_REPORT_MS. There is no timer and no delayed report, so a
// report is never later than the input it stands for: an abandoned screen locks at the limit after its last report and
// never later than the limit after its last input. Mounted once in the clinic layout; renders nothing. The request has
// no body and says nothing about what was typed or where.
import { useEffect } from "react";
import { ACTIVITY_REPORT_MS } from "../../auth/policy";

// `input` covers dictation, handwriting and keyboards that send no keydown. Pointer movement alone is not input, and
// neither is a key that stays down: an object left on a key repeats keydown, and input in a text field, without end.
const INPUT = ["keydown", "keyup", "input", "pointerdown", "wheel"] as const;
const OPTS = { capture: true, passive: true } as const; // capture: a dialog that stops propagation still counts

export function ActivityReport() {
  useEffect(() => {
    let last = 0;
    let held = false; // the latest key event is an auto-repeat; its input event follows it, any other event ends it
    const report = (e: Event) => {
      if (!e.isTrusted) return; // only the browser's own events, never one a script dispatched
      if (e.type !== "input") held = e instanceof KeyboardEvent && e.repeat;
      // Wall clock, as on the server: performance.now() may stand still while the device sleeps. abs(): a clock set back.
      const now = Date.now();
      if (held || Math.abs(now - last) < ACTIVITY_REPORT_MS) return;
      last = now;
      // A failure or refusal changes nothing here: the server is the authority and the next input reports again.
      fetch("/api/v1/activity", { method: "POST", cache: "no-store", keepalive: true }).catch(() => undefined);
    };
    for (const e of INPUT) window.addEventListener(e, report, OPTS);
    return () => {
      for (const e of INPUT) window.removeEventListener(e, report, OPTS);
    };
  }, []);
  return null;
}
