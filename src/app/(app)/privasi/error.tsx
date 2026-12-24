"use client";
// Error state of Privasi & Persetujuan and Permintaan Data Pasien (10 State Copy Patterns: message + "Coba Lagi");
// nothing changed. Next 16 passes `retry`, which re-fetches the page.
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function PrivasiError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Privasi & Persetujuan" />
      <ErrorState message="Register privasi belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
