"use client";
// A work list that keeps itself current (PLAN.md rank 7): re-renders the server page every 30 s while it is visible, and at once when a
// screen that slept longer than that wakes up. A refresh only merges the new server answer, so text typed in a form of the list, the focus
// and the scroll position stay. The same rules as Hari Ini's Refresh (hari-ini/forms.tsx): every round
// carries PASSIVE_COOKIE, so a refresh is never activity and an unattended screen still locks (IAM-7, SET-35). The cookie is only for that one request: the first
// input clears it (a click during the round counts as use), and it ends by itself after 5 s if the round never reports back.
// Before each round the liveness address is asked first. A refresh whose request fails (no network, a gateway page during a restart) makes
// the router load the whole page again, which would drop the typed text; such a round is skipped and the next one tries again.
// A round is also held while a sheet or dialog is open (`layerOpen`), so a refresh cannot take away the row a dialog belongs to along with
// text typed inside it (`last` stays unchanged, so the next beat runs once it closes).
// lazy: a page of an older release still reloads in full when a new one goes live (the router compares build ids); a page that always
// holds a role="dialog" would never refresh (only the console's menu, src/app/vendor/_lib/shell.tsx, does, and WorklistRefresh does not
// stand there); upgrade: hold the round while a field of the page has unsent text.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { PASSIVE_COOKIE } from "../../auth/policy";
import { idle } from "../shell/idle-left";

const INPUT = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
/** Covered, or so close to the limit that the answer would be the lock page. */
const locks = () => "screenLocked" in document.documentElement.dataset || idle.left() < 10_000;
export const layerOpen = (page: Pick<ParentNode, "querySelector">) =>
  page.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
const passive = (on: boolean) => {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${PASSIVE_COOKIE}=${on ? "1; max-age=5" : "; max-age=0"}; path=/; samesite=strict${secure}`;
};
async function reachable(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    return (await fetch("/api/health", { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(5_000) })).ok;
  } catch {
    return false;
  }
}

export function WorklistRefresh({ every = 30_000 }: { every?: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const touched = useRef(false);
  useEffect(() => {
    let gone = false;
    let asking = false;
    let last = Date.now();
    const mark = () => {
      if (!touched.current) passive(false);
      touched.current = true;
    };
    const round = async () => {
      // under the lock cover (shell/activity.tsx) an answer of the server would be the lock page, and what was typed would be gone
      if (document.visibilityState !== "visible" || asking || locks() || layerOpen(document)) return;
      asking = true;
      const up = await reachable();
      asking = false;
      if (gone || !up || locks() || layerOpen(document)) return; // the lock or a dialog may have come while it asked
      last = Date.now();
      // Real input is reported by the shell itself (shell/activity.tsx).
      passive(true);
      touched.current = false;
      start(() => router.refresh());
    };
    const woke = () => {
      if (Date.now() - last > every) void round();
    };
    for (const e of INPUT) window.addEventListener(e, mark, { passive: true });
    document.addEventListener("visibilitychange", woke);
    const t = setInterval(round, every);
    return () => {
      gone = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", woke);
      for (const e of INPUT) window.removeEventListener(e, mark);
      passive(false);
    };
  }, [router, every]);
  useEffect(() => {
    if (!pending) passive(false);
  }, [pending]);
  return null;
}
