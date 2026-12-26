"use client";
// The code screen when a refresh fails on the server: nobody stands there to press "Coba Lagi", so it tries again by itself.
import { useEvery5Seconds } from "../../layar-antrean/[token]/refresh";

export default function ScreenError({ retry }: { error: unknown; retry: () => void }) {
  useEvery5Seconds(retry);
  return (
    <main className="grid min-h-dvh place-content-center gap-3 bg-[var(--bg-grouped)] p-8 text-center text-[clamp(1.25rem,2.5vmin,2.5rem)] leading-snug">
      <h1 className="m-0 text-[1em] font-bold">Sambungan terputus</h1>
      <p className="m-0 text-[var(--label-2)]">Layar mencoba lagi dengan sendirinya. Bila lama, minta manajer mencatat kehadiran Anda.</p>
    </main>
  );
}
