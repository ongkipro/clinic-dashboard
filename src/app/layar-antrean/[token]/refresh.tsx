"use client";
// The living part of the TV: it refreshes the display every 5 seconds (server render, no client data), shows the time, asks the screen
// to stay awake and says when the connection is gone. With SET-40 voice on, every new call is spoken once, oldest first: number and room
// only (browser speech; never a name).
import { Volume2, WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { time, ZONE } from "../../(app)/jadwal/labels";
import { type Call, newCalls } from "./calls";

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

export function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try { lock = await navigator.wakeLock?.request("screen"); } catch { /* the device decides; the screen works without it */ }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => { document.removeEventListener("visibilitychange", ask); void lock?.release().catch(() => {}); };
  }, []);
}

const maxAt = (calls: readonly Call[]) => calls.reduce((m, c) => (c.at > m ? c.at : m), 0);

// now: the server's clock, new in every answer, so an old value means the answers stopped. The time shown runs on from it, because the
// clock of a TV is often wrong. tz: the zone of the display's branch.
export function Refresh({ voice, calls, now, tz }: { voice: boolean; calls: readonly Call[]; now: number; tz: string }) {
  const { refresh } = useRouter();
  const after = useRef(maxAt(calls));
  const [clock, setClock] = useState(now);
  const [lost, setLost] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useAwake();
  useEvery5Seconds(refresh);
  const say = useCallback((text: string, volume = 1) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "id-ID";
    u.volume = volume;
    u.onerror = (event) => {
      if (event.error === "not-allowed") setBlocked(true);
    };
    window.speechSynthesis.speak(u);
  }, []);
  useEffect(() => {
    if (!voice) return;
    say(".", 0);
  }, [voice, say]);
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
    const spoken = newCalls(calls, after.current);
    const top = maxAt(calls);
    if (top > after.current) after.current = top;
    if (!voice) return;
    for (const c of spoken) say(`Nomor ${c.number} ${c.room}`);
  }, [voice, calls, say]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        {voice && blocked && (
          <Button type="button" size="lg" onClick={() => { setBlocked(false); say("Suara menyala."); }}>
            <Volume2 aria-hidden="true" />Nyalakan Suara
          </Button>
        )}
        <p className="m-0 whitespace-nowrap font-semibold tabular-nums">{`${time(new Date(clock), tz)} ${ZONE[tz] ?? ""}`}</p>
      </div>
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
