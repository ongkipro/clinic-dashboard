"use client";
// Running stage timers alone, so Ruang Tindakan's list doesn't bundle the start, finish, note and helper forms.
import { useEffect, useRef, useState } from "react";
import { useAnnounce } from "../../../components/ui/announcer";
import { clock, lateBy } from "./labels";

// The running stage time (mm:ss), from the stage start shifted by the server/browser clock offset; frozen while paused.
export function StageTimer({ stageStartedAt, pausedAt, serverNow }: { stageStartedAt: string; pausedAt: string | null; serverNow: string }) {
  const [offset] = useState(() => new Date(serverNow).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    if (pausedAt) return;
    const t = setInterval(() => setNow(Date.now() + offset), 1_000);
    return () => clearInterval(t);
  }, [pausedAt, offset]);
  const end = pausedAt ? new Date(pausedAt).getTime() : now;
  const s = Math.max(0, Math.floor((end - new Date(stageStartedAt).getTime()) / 1_000));
  const text = clock(s);
  return <span role="timer" aria-label={`Waktu tahap ${text}${pausedAt ? ", dijeda" : ""}`} className="text-2xl font-bold leading-8 tabular-nums">{text}</span>;
}

/** Two short tones. A browser that has not been touched yet plays nothing; colour and words stay. */
function ring() {
  try {
    const a = new AudioContext();
    for (const at of [0, 0.35]) {
      const [o, g] = [a.createOscillator(), a.createGain()];
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.2, a.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + at + 0.3);
      o.connect(g).connect(a.destination);
      o.start(a.currentTime + at);
      o.stop(a.currentTime + at + 0.3);
    }
    setTimeout(() => void a.close(), 1_500);
  } catch { /* no sound on this device */ }
}

export function TimeLeft({ stageStartedAt, pausedAt, minutes, serverNow, name, small = false }: { stageStartedAt: string; pausedAt: string | null; minutes: number; serverNow: string; name: string; small?: boolean }) {
  const say = useAnnounce();
  const [offset] = useState(() => new Date(serverNow).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    if (pausedAt) return;
    const t = setInterval(() => setNow(Date.now() + offset), 1_000);
    return () => clearInterval(t);
  }, [pausedAt, offset]);
  const left = Math.ceil((new Date(stageStartedAt).getTime() + minutes * 60_000 - (pausedAt ? new Date(pausedAt).getTime() : now)) / 1_000);
  const over = left <= 0;
  const was = useRef(over);
  useEffect(() => {
    if (over && !was.current) { ring(); say(`Waktu ${minutes} menit sudah cukup, ${name}.`); }
    was.current = over;
  }, [over, minutes, name, say]);
  return (
    <span role="timer" className={`${small ? "text-sm font-semibold" : left <= -3_600 ? "text-base font-semibold" : "text-2xl font-bold leading-8"} tabular-nums [overflow-wrap:anywhere] ${over ? "text-destructive" : left <= 300 ? "text-warning" : ""}`}>
      {over ? lateBy(-left, minutes) : `Sisa ${clock(left)}`}{pausedAt ? " (dijeda)" : ""}
    </span>
  );
}
