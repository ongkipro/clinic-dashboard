"use client";
// Error state of Pasienku (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function PasienkuError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pasienku" />
      <ErrorState message="Pasienku belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
