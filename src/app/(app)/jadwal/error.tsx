"use client";
// Error state of Jadwal and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5).
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function JadwalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Jadwal" />
      <ErrorState message="Jadwal belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
