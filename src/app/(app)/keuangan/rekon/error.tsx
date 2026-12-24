"use client";
// Error state of Rekonsiliasi (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. PARKED with page.tsx (target: src/app/(app)/keuangan/rekon/error.tsx).
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";

export default function RekonError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Rekonsiliasi" />
      <ErrorState message="Rekonsiliasi belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
