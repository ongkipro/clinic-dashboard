"use client";
// Error state of Pendampingan and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5); a change just sent may have been saved, so the copy says so (HYG-AUDIT-95, HYG-AUDIT-96).
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function PendampinganError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pendampingan" />
      <ErrorState message="Pendampingan belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
