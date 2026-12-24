"use client";
// Error state of Pesan (10 State Copy Patterns: message + "Coba Lagi"). It also replaces a thread that failed to load after a send, so it does not say that
// nothing changed.
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function PesanError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pesan" />
      <ErrorState message="Pesan belum bisa dimuat. Pesan yang baru dikirim mungkin sudah tersimpan; muat ulang sebelum mengirim lagi." onRetry={retry} />
    </main>
  );
}
