"use client";
// Error state of Log Audit (10 State Copy Patterns: message + "Coba Lagi"). Next 16 passes `retry`,
// which re-fetches the page (the older prop only re-rendered the failed payload).
import { PageError } from "../../../components/templates/page-error";

export default function AuditError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Log Audit" message="Log audit belum bisa dimuat." onRetry={retry} error={error} />;
}
