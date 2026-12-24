"use client";
// Error state of Piutang & Kewajiban Layanan (10 State Copy Patterns: message + "Coba Lagi"); a change just sent may have been saved, so the copy says so (HYG-AUDIT-95).
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";

export default function KewajibanError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Piutang & Kewajiban Layanan" />
      <ErrorState message="Data kewajiban belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
