"use client";
// The day a phone shows in the week of Jadwal Praktik. It lives outside the form: another role is another page for the router, and a form drawn anew must not go
// back to today under the hands of somebody who picked Thursday (A28-2). It belongs to one branch and week (`scope`) and to one visit: elsewhere, and after
// leaving the page, the day is the one the link asks for, else today.
import { useEffect, useSyncExternalStore } from "react";
import { Button } from "../../../components/ui/button";

let picked: { scope: string; day: string } | null = null;
const watchers = new Set<() => void>();
const set = (v: typeof picked) => { picked = v; for (const w of watchers) w(); };
export const pickDay = (scope: string, day: string) => set({ scope, day });

/** The day a phone shows: the picked one, else `start`. */
export function useShownDay(scope: string, start: string): string {
  const now = useSyncExternalStore((w) => { watchers.add(w); return () => { watchers.delete(w); }; }, () => picked, () => null);
  return now?.scope === scope ? now.day : start;
}

/** Forgets the picked day. With `scope`, in the page's body, also where a role has nobody and so no grid: another branch or week shown once, and the day is gone
 *  in the first one too. Without it, on the page around the body, for who leaves while that still loads. Another role or week is the same path; any other path
 *  ends the visit. The router hides a page it keeps (its effects end), and the new address stands once this has run; away and back before that is no visit
 *  elsewhere, and decides only which day is shown first. */
export function ForgetDay({ scope }: { scope?: string }) {
  useEffect(() => {
    if (scope && picked && picked.scope !== scope) set(null);
    return () => { setTimeout(() => { if (location.pathname !== "/jadwal-staf") set(null); }); };
  }, [scope]);
  return null;
}

/** In the week itself: only where one day is shown at a time (a wide screen has all seven in sight) and that is another day. The button goes with the press, so
 *  the focus moves to the button of that day. */
export function GoToDay({ scope, start, day }: { scope: string; start: string; day: string }) {
  if (useShownDay(scope, start) === day) return null;
  return (
    <Button type="button" variant="outline" size="sm" className="@min-[52rem]/page:hidden" onClick={(e) => {
      e.currentTarget.closest("main")?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();
      pickDay(scope, day);
    }}>Buka hari kosong pertama</Button>
  );
}
