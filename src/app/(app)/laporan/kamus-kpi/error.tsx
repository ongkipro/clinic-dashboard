"use client";
// Error state of Kamus KPI (10 State Copy Patterns: message + "Coba Lagi"); nothing changed (F1-24, UI-5).
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";
import { BACK } from "../notes";

export default function KamusKpiError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Kamus KPI" back={BACK} />
      <ErrorState message="Kamus KPI belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
