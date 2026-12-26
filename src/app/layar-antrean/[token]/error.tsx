"use client";
// The TV when a refresh fails on the server (UI-5): nobody can press "Coba Lagi" there, so it tries again by itself every 5 seconds.
import { useEvery5Seconds } from "./refresh";

export default function ScreenError({ retry }: { error: unknown; retry: () => void }) {
  useEvery5Seconds(retry);
  return (
    <main className="grid min-h-dvh place-content-center gap-3 bg-[var(--bg-grouped)] p-8 text-center text-[clamp(1.25rem,2.5vw,3rem)] leading-snug">
      <h1 className="m-0 text-[1em] font-bold">Sambungan terputus</h1>
      <p className="m-0 text-[var(--label-2)]">Layar mencoba lagi dengan sendirinya. Tanya petugas untuk nomor yang dipanggil.</p>
    </main>
  );
}
