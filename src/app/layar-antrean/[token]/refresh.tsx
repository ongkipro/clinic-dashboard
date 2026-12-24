"use client";
// The living part of the TV: it refreshes the display every 5 seconds (server render, no client data), shows the time and says when
// the connection is gone. With SET-40 voice on, a new first call is spoken once: number and room only (browser speech; never a name).
import { WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const EVERY = 5000;
const LATE = 20_000; // three answers missed

// router.refresh() leaves the page for the browser's own error screen when the server cannot be reached, and nobody stands at a TV to
// reload it: ask the liveness check first.
const serverUp = () => fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(EVERY - 1000) }).then((r) => r.ok, () => false);

export function useEvery5Seconds(act: () => void) {
  useEffect(() => {
    let live = true;
    const t = setInterval(async () => {
      if ((await serverUp()) && live) act();
    }, EVERY);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [act]);
}

// lazy: always WIB; the feed (queue_display_feed) does not carry the branch's time zone. Add it there for a clinic in WITA or WIT.
const wib = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

// now: the server's clock, new in every answer, so an old value means the answers stopped. The time shown runs on from it, because the
// clock of a TV is often wrong.
export function Refresh({ voice, current, now }: { voice: boolean; current: string; now: number }) {
  const { refresh } = useRouter();
  const last = useRef(current);
  const [clock, setClock] = useState(now);
  const [lost, setLost] = useState(false);
  useEvery5Seconds(refresh);
  useEffect(() => {
    const at = performance.now();
    const t = setInterval(() => {
      const since = performance.now() - at;
      setClock(now + since);
      setLost(since > LATE);
    }, 1000);
    return () => clearInterval(t);
  }, [now]);
  useEffect(() => {
    if (!voice || !current || current === last.current) return;
    last.current = current;
    if ("speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance(`Nomor ${current}`);
      u.lang = "id-ID";
      window.speechSynthesis.speak(u);
    }
  }, [voice, current]);
  return (
    <>
      <p className="m-0 whitespace-nowrap font-semibold tabular-nums">{wib.format(clock)} WIB</p>
      <div role="status" className="w-full empty:hidden">
        {lost && (
          <p className="m-0 flex items-center gap-3 rounded-[var(--radius-group)] bg-[var(--warning-soft)] px-6 py-3 font-semibold text-[var(--warning)]">
            <WifiOff aria-hidden className="size-[1.2em] shrink-0" />
            Sambungan terputus. Nomor di layar mungkin sudah berubah.
          </p>
        )}
      </div>
    </>
  );
}
