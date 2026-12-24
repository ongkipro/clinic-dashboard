"use client";
// Error state of Pengaturan (10 State Copy Patterns: message + "Coba Lagi"). Next 16
// passes `retry`; the error itself is not shown.
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function PengaturanError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pengaturan" subtitle="Cara kerja klinik, cabang dan aplikasi." />
      <ErrorState message="Pengaturan belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
