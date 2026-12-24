"use client";
// Error state of Log Audit (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. Next 16 passes `retry`,
// which re-fetches the page (the older prop only re-rendered the failed payload).
import { PageTitle } from "../../../components/templates/templates";
import { ErrorState } from "../../../components/ui/states";

export default function AuditError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Log Audit" />
      <ErrorState message="Log audit belum dapat ditampilkan. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
