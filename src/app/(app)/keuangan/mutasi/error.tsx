"use client";
// Error state of Mutasi Pembayaran (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";
import { MUTASI_TITLE } from "./labels";

export default function MutasiError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={MUTASI_TITLE} />
      <ErrorState message="Mutasi pembayaran belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
