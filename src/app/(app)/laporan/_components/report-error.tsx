// Error state of a Laporan page (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. Plain component: each route's error.tsx ("use client") renders it with its own title.
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";
import { BACK } from "../notes";

export function ReportError({ title, retry }: { title: string; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={title} back={BACK} />
      <ErrorState message="Laporan belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
