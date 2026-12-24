"use client";
// Error state of Ringkasan Keuangan (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. The error's own text is never shown.
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";

export default function RingkasanKeuanganError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Ringkasan Keuangan" />
      <ErrorState message="Ringkasan keuangan belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
