"use client";
// Error state of Kamus KPI (10 State Copy Patterns: message + "Coba Lagi"); nothing changed (F1-24, UI-5).
import { ErrorState } from "../../../../components/ui/states";

export default function KamusKpiError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Kamus KPI</h1>
      <ErrorState message="Kamus KPI belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
