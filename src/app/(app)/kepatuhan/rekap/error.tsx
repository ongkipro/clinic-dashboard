"use client";
// Error state of Rekap untuk Dinas (message + "Coba Lagi"); the error itself is not shown.
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";

export default function RekapError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Rekap untuk Dinas" />
      <ErrorState message="Rekap belum dapat ditampilkan. Coba lagi sebentar lagi." onRetry={retry} />
    </main>
  );
}
