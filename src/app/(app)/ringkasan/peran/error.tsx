"use client";
// Error state of Ringkasan per peran (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. The route serves several role homes,
// so the title is the generic one (F1-24, UI-5).
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";

export default function RingkasanPeranError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Ringkasan" />
      <ErrorState message="Ringkasan belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
