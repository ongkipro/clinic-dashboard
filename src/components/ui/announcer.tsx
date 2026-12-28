"use client";
// One live region above controls that leave the page with their own success (GAP-14 Antrean: Panggil and Lewati move the ticket to
// another list; Staf: Akhiri Keanggotaan and Cabut Peran remove themselves). Announcer goes around the page, Announcement once near its
// title; a control writes there from its action's own answer (useAnnounce), so the answer outlives it. Refusals stay beside the control.
// Wrapping the action makes it a client function: a submit before hydration waits for React's replay instead of a native server-action
// POST (acceptable on signed-in staff pages).
import Link from "next/link";
import { createContext, useContext, useState } from "react";

type Next = { href: string; label: string }; // where the work on what just left the list goes on
const Announce = createContext<(m: string, next?: Next) => void>(() => {});
const AnnouncementText = createContext<{ text: string; n: number; next?: Next }>({ text: "", n: 0 });
export const useAnnounce = () => useContext(Announce);

export function Announcer({ children }: { children: React.ReactNode }) {
  const [say, setSay] = useState<{ text: string; n: number; next?: Next }>({ text: "", n: 0 });
  return (
    <Announce.Provider value={(text, next) => setSay((s) => ({ text, n: s.n + 1, next }))}>
      <AnnouncementText.Provider value={say}>{children}</AnnouncementText.Provider>
    </Announce.Provider>
  );
}
// Always mounted (a live region must exist before its text changes); empty it is sr-only, so it takes no grid row. The text is
// keyed by a counter, so the same answer twice is read twice. `quiet`: always sr-only, for a page whose row shows the result itself
// (templates/worked-row.tsx), so nothing under the title moves.
export function Announcement({ quiet = false }: { quiet?: boolean }) {
  const { text, n, next } = useContext(AnnouncementText);
  return <p role="status" aria-live="polite" className={text && !quiet ? "m-0 font-semibold text-[var(--success)] [overflow-wrap:anywhere]" : "sr-only"}><span key={n}>{text}{next && !quiet && <> <Link href={next.href} className="font-semibold text-primary underline underline-offset-2">{next.label}</Link></>}</span></p>;
}
