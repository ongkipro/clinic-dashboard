"use client";
// Error state of Dokumen Cabang (as Kepatuhan's): the message and Coba Lagi; the error itself is not shown.
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";

export default function DokumenCabangError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Dokumen Cabang" back={{ label: "Kepatuhan & Pendapat Ahli", href: "/kepatuhan" }} />
      <ErrorState message="Dokumen cabang belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />
    </main>
  );
}
