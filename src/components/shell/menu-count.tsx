"use client";
// The number beside a menu item (counts.ts). It streams in after the page; until then, for 0 and for a failed count there is
// nothing to see, but its room is kept, so a row never wraps or moves when the number arrives. A closed group and the
// icon rail show a dot instead (shell.module.css), with the number of everything they hide in the name. The spoken text belongs to the link or button it sits in ("Pesan, 3 menunggu").
import { Suspense, use } from "react";
import type { CountedPage, MenuCounts } from "./counts";

// The compiler keeps this equal to counts.ts, which is server code: only its types reach the browser.
const COUNTED: Record<CountedPage, true> = { persetujuan: true, pesan: true, lead: true, "booking-online": true, "tindak-lanjut": true, "permintaan-kontrol": true, "daftar-tunggu": true, "permintaan-klinis": true };
const isCounted = (id: string): id is CountedPage => Object.hasOwn(COUNTED, id);

function Value({ counts, ids }: { counts: Promise<MenuCounts>; ids: CountedPage[] }) {
  const all = use(counts);
  const n = ids.reduce((sum, id) => sum + (all[id] ?? 0), 0);
  return n ? <Pill n={n} of={ids.join(" ")} words="menunggu" /> : null;
}

function Pill({ n, of, words }: { n: number; of: string; words: string }) {
  return (
    <span
      data-menu-count={of}
      className="tabular inline-flex h-[min(1.25rem,26px)] min-w-[min(1.25rem,26px)] items-center justify-center rounded-full border border-border bg-background px-1.5 text-[min(0.75rem,16px)] font-medium text-foreground"
    >
      <span aria-hidden="true">{n > 99 ? "99+" : n}</span>
      <span className="sr-only">{`, ${n} ${words}`}</span>
    </span>
  );
}

const SLOT = "ml-auto inline-flex min-w-[min(2.25rem,44px)] shrink-0 justify-end";
/** The same number where it is known with the page (the console). `of`: the page it counts. */
export const KnownCount = ({ n, of, words }: { n: number; of: string; words: string }) => (n > 0 ? <span data-count-slot className={SLOT}><Pill n={n} of={of} words={words} /></span> : null);

export function MenuCount({ counts, ids }: { counts?: Promise<MenuCounts>; ids: readonly string[] }) {
  const counted = ids.filter(isCounted);
  if (!counts || counted.length === 0) return null;
  return (
    <span data-count-slot className={SLOT}>
      <Suspense fallback={null}>
        <Value counts={counts} ids={counted} />
      </Suspense>
    </span>
  );
}
