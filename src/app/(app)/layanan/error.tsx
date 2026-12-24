"use client";
// Error state of Master Layanan (10 State Copy Patterns: message + "Coba Lagi").
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function LayananError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Master Layanan" />
      <ErrorState message="Master Layanan belum dapat ditampilkan. Coba lagi sebentar." onRetry={retry} />
    </main>
  );
}
