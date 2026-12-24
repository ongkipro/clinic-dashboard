"use client";
// The idle lock (IAM-7 120 s, SET-35) in the page. The server decides it and sees requests but not typing, and the page did not know: names of
// patients stayed readable on a desk nobody stood at until something was pressed. Two things here, mounted once in the clinic layout:
// 1. Real input is reported at once, then at most every ACTIVITY_REPORT_MS, so a form that takes longer than the limit is not locked under the
//    person filling it in (HYG-AUDIT-120). There is no delayed report, so a report is never later than the input it stands for. The request
//    has no body and says nothing about what was typed or where.
// 2. The page covers itself when the limit has passed since the last report the server took (lock-cover.tsx), and locks the session. That is
//    never later than the limit after the last input, and never later than the server's own lock, so a press can not lose a form to it.
// Tabs of one browser share the session, so they share the time of the last report too.
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ACTIVITY_REPORT_MS } from "../../auth/policy";
import { rememberPage } from "./last-page";
import { LockCover } from "./lock-cover";

// `input` covers dictation, handwriting and keyboards that send no keydown. Pointer movement alone is not input, and
// neither is a key that stays down: an object left on a key repeats keydown, and input in a text field, without end.
const INPUT = ["keydown", "keyup", "input", "pointerdown", "wheel"] as const;
const OPTS = { capture: true } as const; // capture: a dialog that stops propagation still counts
const ADDRESS = "/api/v1/activity";
const SHARED = "shell.active"; // the time of the last report, for the other tabs

const shared = (): number => {
  try {
    return Number(localStorage.getItem(SHARED)) || 0;
  } catch {
    return 0;
  }
};
const share = (at: number) => {
  try {
    localStorage.setItem(SHARED, String(at));
  } catch {
    // no storage: every tab counts for itself
  }
};

/** Whether nobody has been here for `limit`. A clock that was set back counts by its distance, never as "still here". */
export const isIdle = (now: number, last: number, limit: number) => Math.abs(now - last) >= limit;

export function ActivityReport({ staffId, name, clinic, limitMs }: { staffId: string; name: string; clinic: string; limitMs: number }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const cover = useRef<{ root: HTMLElement; lift: () => void } | null>(null);
  const base = useRef(0);
  const path = usePathname();
  useEffect(rememberPage, [path]);

  const lift = useCallback(() => {
    const was = cover.current;
    if (!was) return;
    cover.current = null;
    base.current = Date.now();
    share(base.current);
    setRoot(null);
    was.lift();
  }, []);

  useEffect(() => {
    let last = 0;
    let held = false; // the latest key event is an auto-repeat; its input event follows it, any other event ends it
    // The page that mounts this was just answered by the server, which counted it.
    if (!base.current) share((base.current = Date.now()));
    const lock = () => {
      if (cover.current) return;
      rememberPage();
      cover.current = coverPage();
      setRoot(cover.current.root);
      fetch(ADDRESS, { method: "DELETE", cache: "no-store", keepalive: true }).catch(() => undefined);
    };
    const due = () => {
      base.current = Math.max(base.current, Math.min(shared(), Date.now()));
      return isIdle(Date.now(), base.current, limitMs);
    };
    const look = () => {
      if (!cover.current && due()) lock();
    };
    const report = (e: Event) => {
      if (cover.current) {
        // What still listens under the cover (an open sheet closes on Escape, the shell opens its search) must not hear the keys of the lock.
        if (e instanceof KeyboardEvent && (e.key === "Escape" || !(e.target instanceof Node && cover.current.root.contains(e.target)))) e.stopImmediatePropagation();
        return;
      }
      if (!e.isTrusted) return; // only the browser's own events, never one a script dispatched
      if (e.type !== "input") held = e instanceof KeyboardEvent && e.repeat;
      // Wall clock, as on the server: performance.now() may stand still while the device sleeps. abs(): a clock set back.
      const now = Date.now();
      if (due()) {
        // the first press after a sleep: it meets the cover, not the page
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
        return lock();
      }
      if (held || Math.abs(now - last) < ACTIVITY_REPORT_MS) return;
      last = now;
      // The server is the authority: refused means locked or ended, also when another device ended the session. Without an answer the time of
      // the last report stays the old one, as on the server.
      fetch(ADDRESS, { method: "POST", cache: "no-store", keepalive: true }).then(
        (r) => {
          if (r.status === 401) return lock();
          if (!r.ok) return;
          base.current = Math.max(base.current, now);
          share(base.current);
        },
        () => undefined,
      );
    };
    // Unlocked in another tab: open here too, if it is still the same person.
    const elsewhere = (e: StorageEvent) => {
      if (e.key !== SHARED || !cover.current) return;
      fetch(`${ADDRESS}?staf=${staffId}`, { cache: "no-store" }).then(
        (r) => {
          if (r.status === 204) lift();
          else if (r.status === 409) window.location.reload();
        },
        () => undefined,
      );
    };
    const beat = setInterval(look, 1_000);
    for (const e of INPUT) window.addEventListener(e, report, e === "wheel" ? { capture: true, passive: true } : OPTS);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("pageshow", look);
    window.addEventListener("storage", elsewhere);
    return () => {
      clearInterval(beat);
      for (const e of INPUT) window.removeEventListener(e, report, OPTS);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("pageshow", look);
      window.removeEventListener("storage", elsewhere);
    };
  }, [limitMs, staffId, lift]);
  // The layout goes (signed out, or the server's own lock page): nothing may stay covered.
  useEffect(() => () => {
    cover.current?.lift();
    cover.current = null;
  }, []);

  return root && createPortal(<LockCover staffId={staffId} name={name} clinic={clinic} minutes={Math.round(limitMs / 60_000)} onOpen={lift} />, root);
}

// Everything in the document but the cover: not drawn (html[data-screen-locked] in styles/layer.css), not reachable and not read aloud
// (inert), also a sheet or a menu that is open and what is added later. The page stays mounted, so typed text and the scroll position stay.
function coverPage(): { root: HTMLElement; lift: () => void } {
  const html = document.documentElement;
  const root = document.createElement("div");
  root.dataset.screenLock = "";
  const focus = document.activeElement;
  const title = document.title; // it can hold the name of a patient
  const mine = new Set<Element>();
  const hide = () => {
    for (const el of document.body.children) {
      if (el === root || el.hasAttribute("inert")) continue;
      el.setAttribute("inert", "");
      mine.add(el);
    }
  };
  // An open sheet closes when the press or the focus goes elsewhere, and it would take its text with it. React listens on `root` itself.
  for (const e of ["pointerdown", "mousedown", "touchstart", "click", "focusin", "focusout", "keydown", "keyup"]) root.addEventListener(e, (x) => x.stopPropagation());
  html.dataset.screenLocked = "";
  hide();
  document.body.append(root);
  document.title = "Layar Terkunci";
  const more = new MutationObserver(hide);
  more.observe(document.body, { childList: true });
  return {
    root,
    lift: () => {
      more.disconnect();
      delete html.dataset.screenLocked;
      for (const el of mine) el.removeAttribute("inert");
      root.remove();
      if (document.title === "Layar Terkunci") document.title = title;
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus({ preventScroll: true });
    },
  };
}
