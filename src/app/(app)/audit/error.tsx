"use client";
// Error state of Log Audit (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. Next 16 passes `retry`,
// which re-fetches the page (the older prop only re-rendered the failed payload).
import { ErrorState } from "../../../components/ui/states";

export default function AuditError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Log Audit</h1>
      <ErrorState message="Log audit belum dapat ditampilkan. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
