"use client";
// Error state of Ekspor Keuangan (10 State Copy Patterns: message + "Coba Lagi"); nothing changed (F1-24, UI-5).
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";

export default function EksporKeuanganError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Ekspor Keuangan" />
      <ErrorState message="Daftar ekspor belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
