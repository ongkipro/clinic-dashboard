"use client";
// Error state of Katalog & Harga (10 State Copy Patterns: message + "Coba Lagi").
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function KatalogError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Katalog & Harga" />
      <ErrorState message="Katalog belum dapat ditampilkan. Coba lagi sebentar." onRetry={retry} />
    </main>
  );
}
