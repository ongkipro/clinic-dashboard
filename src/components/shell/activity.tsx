"use client";
// The idle lock (IAM-7 120 s, SET-35) in the page. The server decides it and sees requests but not typing, and the page did not know: names of
// patients stayed readable on a desk nobody stood at until something was pressed. Two things here, mounted once in the clinic layout:
// 1. Real input is reported at once, then at most every ACTIVITY_REPORT_MS, so a form that takes longer than the limit is not locked under the
//    person filling it in (HYG-AUDIT-120). There is no delayed report, so a report is never later than the input it stands for. The request
//    has no body and says nothing about what was typed or where, only whose page it is.
// 2. The page covers itself when the limit has passed since the last report the server took (lock-cover.tsx), and locks the session. That is
//    never later than the limit after the last input, and never later than the server's own lock, so a press can not lose a form to it.
// Tabs of one browser share the session, so they share the time of the last report too, with the member of staff it stands for: when somebody
// else signs in, a page drawn for the person before is loaded again. A lock found by one tab is asked for by the others.
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ACTIVITY_REPORT_MS } from "../../auth/policy";
import { idle } from "./idle-left";
import { LOCKED, rememberPage, sayLocked } from "./last-page";
import { LockCover } from "./lock-cover";

// `input` covers dictation, handwriting and keyboards that send no keydown. Pointer movement alone is not input, and
// neither is a key that stays down: an object left on a key repeats keydown, and input in a text field, without end.
const INPUT = ["keydown", "keyup", "input", "pointerdown", "click", "wheel"] as const; // click: voice control and screen readers send nothing else
const OPTS = { capture: true } as const; // capture: a dialog that stops propagation still counts
const ADDRESS = "/api/v1/activity";
const SHARED = "shell.active"; // the last report, for the other tabs: "<staff id> <time>"

const shared = (): { staff: string; at: number } | null => {
  try {
    const [staff, at] = (localStorage.getItem(SHARED) ?? "").split(" ");
    return Number(at) > 0 ? { staff, at: Number(at) } : null;
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // no storage: every tab counts for itself
  }
};

/** Whether nobody has been here for `limit`. A clock that was set back counts by its distance, never as "still here". */
export const isIdle = (now: number, last: number, limit: number) => Math.abs(now - last) >= limit;
/** The newer of this tab's report and that of the other tabs. One from the future (the clock was set back) says nothing: it would count as
 *  "just now" at every look, and the page would stay open until the clock has caught up. The same holds for a time of this tab. */
export const lastReport = (now: number, mine: number, others: number) => (others > now ? mine : mine > now ? others : Math.max(mine, others));

// Somebody else signed in in this browser: neither the page nor its address, which can name a patient, is theirs.
const leave = () => window.location.replace("/");

export function ActivityReport({ staffId, name, clinic, limitMs }: { staffId: string; name: string; clinic: string; limitMs: number }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const cover = useRef<{ root: HTMLElement; lift: () => void } | null>(null);
  const base = useRef(0); // the last report by the wall clock, as on the server
  const since = useRef(0); // the same by the clock of the page, which nobody sets back (it may stand still while the device sleeps)
  const locking = useRef<Promise<unknown>>(Promise.resolve());
  const opening = useRef(false); // a password is on its way: no lock may be sent now, it would arrive after it
  const ready = useCallback((on: boolean) => {
    opening.current = on;
    return locking.current;
  }, []);
  const seen = useCallback((at: number) => {
    base.current = at;
    since.current = performance.now() - Math.max(0, Date.now() - at);
  }, []);
  const typed = useRef(false); // something was typed on this page and no form was sent or emptied since
  const [unsaved, setUnsaved] = useState(false);
  const path = usePathname();
  useEffect(() => {
    typed.current = false;
    rememberPage(staffId);
  }, [path, staffId]);

  const lift = useCallback(() => {
    const was = cover.current;
    if (!was) return;
    cover.current = null;
    seen(Date.now());
    write(SHARED, `${staffId} ${base.current}`);
    setRoot(null);
    was.lift();
  }, [seen, staffId]);

  useEffect(() => {
    let last = 0;
    let told = false; // the server knows that this page is covered
    let sending = false;
    let gone = false; // signed out: a late answer must not cover the sign-in page
    let held = false; // the latest key event is an auto-repeat; its input or click event follows it, any other event ends it
    // The page that mounts this was just answered by the server, which counted it.
    if (!base.current) {
      seen(Date.now());
      write(SHARED, `${staffId} ${base.current}`);
    }
    // Again with every look until it is answered: without it a reload would show the page until the server's own limit.
    const tell = () => {
      if (told || sending || opening.current) return;
      sending = true;
      locking.current = fetch(`${ADDRESS}?staf=${staffId}`, { method: "DELETE", cache: "no-store", keepalive: true, signal: AbortSignal.timeout(5_000) })
        .then((r) => {
          if (r.status === 409) return leave();
          told = r.ok;
          if (told) sayLocked();
        }, () => undefined)
        .finally(() => {
          sending = false;
        });
    };
    // known: the server said so itself, so it is not told
    const lock = (known = false) => {
      if (cover.current || gone) return;
      rememberPage(staffId);
      setUnsaved(typed.current && [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("main textarea, main input, [role=dialog] textarea, [role=dialog] input")].some(holdsText));
      cover.current = coverPage();
      setRoot(cover.current.root);
      told = known;
      tell();
    };
    // May this page stay, or open again? Asked when another tab was unlocked, was locked, or belongs to somebody else by now.
    // Every event asks for itself, and only the newest question may open or change anything: an answer from before a lock says nothing now.
    let asked = 0;
    let asking = false;
    const ask = (open: boolean) => {
      const mine = ++asked;
      asking = true;
      const sent = locking.current; // a lock on its way is waited for, and one that is sent meanwhile makes the answer an old one
      sent.then(() => fetch(`${ADDRESS}?staf=${staffId}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) })).then(
        (r) => {
          if (r.status === 409 && mine === asked) leave();
          else if (r.status === 401) {
            told = true; // locked or over already
            lock(true);
          }
          else if (mine !== asked) return;
          else if (r.status === 204 && cover.current) {
            if (open && sent === locking.current) lift();
          } else if (r.status === 204) write(SHARED, `${staffId} ${base.current}`); // still the same person: the stamp was an old one
        },
        () => undefined,
      ).finally(() => {
        if (mine === asked) asking = false;
      });
    };
    const due = () => {
      const now = Date.now();
      const other = shared();
      const at = other?.staff === staffId ? lastReport(now, base.current, other.at) : base.current;
      if (at !== base.current) seen(at);
      return isIdle(now, base.current, limitMs) || performance.now() - since.current >= limitMs;
    };
    idle.left = () => (cover.current || due() ? 0 : limitMs - Math.max(Math.abs(Date.now() - base.current), performance.now() - since.current));
    const look = () => {
      if (cover.current) {
        if (told || asking || sending) return;
        return due() ? tell() : ask(true); // not due any more: unlocked in another tab before this one could send its lock, which must not go now
      }
      if (due()) return lock();
      if (!asking && (shared()?.staff ?? staffId) !== staffId) ask(false); // somebody else signed in, and the event did not reach this tab
      rememberPage(staffId); // also when only the filter in the address changed
    };
    const report = (e: Event) => {
      if (cover.current) {
        // What still listens under the cover (an open sheet closes on Escape, the shell opens its search) must not hear the keys of the lock.
        if (e instanceof KeyboardEvent && (e.key === "Escape" || !(e.target instanceof Node && cover.current.root.contains(e.target)))) e.stopImmediatePropagation();
        return;
      }
      if (!e.isTrusted) return; // only the browser's own events, never one a script dispatched
      if (e.type === "input" && holdsText(e.target)) typed.current = true;
      if (e.type !== "input" && e.type !== "click") held = e instanceof KeyboardEvent && e.repeat;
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
      fetch(`${ADDRESS}?staf=${staffId}`, { method: "POST", cache: "no-store", keepalive: true }).then(
        (r) => {
          if (r.status === 409) return leave();
          if (r.status === 401) {
            lock(true);
            return sayLocked();
          }
          if (!r.ok || cover.current) return;
          if (now > base.current || base.current > Date.now()) seen(now);
          write(SHARED, `${staffId} ${base.current}`);
        },
        () => undefined,
      );
    };
    // Unlocked in another tab: open here too, if it is still the same person. Somebody else: this page is not theirs, covered or not.
    const elsewhere = (e: StorageEvent) => {
      if (e.key === LOCKED) ask(false); // covered as well: the page of a person who is gone does not stay under the cover
      else if (e.key === SHARED && (cover.current || shared()?.staff !== staffId)) ask(true);
    };
    const emptied = () => {
      typed.current = false; // React empties a form whose action succeeded
    };
    const beat = setInterval(look, 1_000);
    document.addEventListener("reset", emptied);
    for (const e of INPUT) window.addEventListener(e, report, e === "wheel" ? { capture: true, passive: true } : OPTS);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("pageshow", look);
    window.addEventListener("storage", elsewhere);
    return () => {
      gone = true;
      idle.left = () => Infinity;
      clearInterval(beat);
      document.removeEventListener("reset", emptied);
      for (const e of INPUT) window.removeEventListener(e, report, OPTS);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("pageshow", look);
      window.removeEventListener("storage", elsewhere);
    };
  }, [limitMs, staffId, lift, seen]);
  // The layout goes (signed out, or the server's own lock page): nothing may stay covered.
  useEffect(() => () => {
    cover.current?.lift();
    cover.current = null;
  }, []);

  return root && createPortal(<LockCover staffId={staffId} name={name} clinic={clinic} minutes={Math.round(limitMs / 60_000)} unsaved={unsaved} ready={ready} onOpen={lift} />, root);
}

// A field whose text a person would miss: not a search, a tick or a hidden value.
const holdsText = (el: EventTarget | null): boolean =>
  (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ["text", "number", "tel", "email", "date", "time", "url"].includes(el.type))) && el.value.trim() !== "" && !el.closest("[role=search]");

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
