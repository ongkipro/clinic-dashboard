"use client";
// Error state of Audit Internal (10 State Copy Patterns: message + "Coba Lagi"). Next 16 passes `retry`, which re-fetches
// the server readers (the older prop only re-rendered the failed payload, so a transient error needed a reload).
import { PageTitle } from "../../../../components/templates/templates";
import { ErrorState } from "../../../../components/ui/states";
import { AUDIT_INTERNAL_TITLE } from "./labels";

export default function AuditInternalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={AUDIT_INTERNAL_TITLE} />
      <ErrorState message="Data audit internal belum dapat ditampilkan. Tidak ada data yang berubah." onRetry={retry} />
    </main>
  );
}
