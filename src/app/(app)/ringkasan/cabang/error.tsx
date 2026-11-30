"use client";
// Error state of Ringkasan Cabang (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. The error's own text is never shown.
import { ErrorState } from "../../../../components/ui/states";

export default function RingkasanCabangError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Ringkasan Cabang</h1>
      <ErrorState message="Ringkasan cabang belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
