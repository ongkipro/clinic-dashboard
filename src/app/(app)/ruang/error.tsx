"use client";
// Error state of Ruang Tindakan (10 State Copy Patterns: message + "Coba Lagi"); a change just sent may have been saved, so the copy says so (HYG-AUDIT-95).
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function RuangError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Ruang Tindakan" />
      <ErrorState message="Ruang tindakan belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
