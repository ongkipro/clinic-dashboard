"use client";
// The living part of the code screen: the clock of the server running on, the seconds this code still stands, and a new one from the server when the minute is
// over. Without an answer the code goes away: an old one on the screen would only be refused. A tablet is asked to stay awake.
import { WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { time, ZONE } from "../../(app)/jadwal/labels";
import { useEvery5Seconds } from "../../layar-antrean/[token]/refresh";

const LATE = 40_000; // past the minute: the server takes the last code for one minute more

function useAwake() {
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

export function ScreenCode({ branch, code, now, until, tz, children }: { branch: string; code: string; now: number; until: number; tz: string; children: React.ReactNode }) {
  const { refresh } = useRouter();
  const [at, setAt] = useState(now);
  useAwake();
  useEffect(() => {
    const from = performance.now();
    const t = setInterval(() => setAt(now + performance.now() - from), 1000);
    return () => clearInterval(t);
  }, [now]);
  const over = at >= until;
  useEvery5Seconds(useCallback(() => { if (over) refresh(); }, [over, refresh]));
  const lost = at > until + LATE;
  const left = Math.max(0, Math.ceil((until - at) / 1000));
  return (
    <>
      <header className="grid min-w-0 gap-1">
        <h1 className="m-0 text-[clamp(1.25rem,4vmin,3rem)] leading-tight font-bold [overflow-wrap:anywhere]">{branch}</h1>
        <p className="m-0 text-[clamp(1.125rem,3vmin,2rem)] font-semibold tabular-nums text-[var(--label-2)]" suppressHydrationWarning>{`${time(new Date(at), tz)} ${ZONE[tz] ?? ""}`}</p>
      </header>
      <div role="status" className="empty:hidden">
        {lost && <p className="m-0 inline-flex items-center gap-3 rounded-[var(--radius-group)] bg-[var(--warning-soft)] px-6 py-3 text-[clamp(1.125rem,2.5vmin,2rem)] font-semibold text-[var(--warning)]"><WifiOff aria-hidden="true" className="size-[1.2em] shrink-0" />Sambungan terputus. Kode baru muncul setelah tersambung lagi.</p>}
      </div>
      {!lost && (
        <>
          <p aria-label={`Kode ${code.split("").join(" ")}`} className="m-0 text-[clamp(3.5rem,min(19vw,24vh),15rem)] leading-none font-bold tabular-nums whitespace-nowrap text-[var(--tint)]">{`${code.slice(0, 3)}\u2009${code.slice(3)}`}</p>
          <p className="m-0 text-[clamp(1rem,2.4vmin,1.75rem)] tabular-nums text-[var(--label-2)]">{left > 0 ? `Berganti dalam ${left} detik` : "Mengambil kode baru…"}</p>
          {children}
          <p className="m-0 max-w-[34em] text-[clamp(1rem,2.4vmin,1.75rem)] leading-snug text-[var(--label-2)]">Pindai dengan ponsel, atau buka Saya › Kehadiran Saya dan ketik kodenya. Lalu tekan Datang atau Pulang.</p>
        </>
      )}
    </>
  );
}
