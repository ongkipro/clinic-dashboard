"use client";
// Error state of Logbook (10 State Copy Patterns: message + "Coba Lagi"). A page can also fail right after a saved change, so the text does not say that nothing changed.
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function LogbookError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Logbook Alat, Sterilisasi & Limbah" />
      <ErrorState message="Logbook belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
