"use client";
// Error state of Audit Internal (10 State Copy Patterns: message + "Coba Lagi"). Next 16 passes `retry`, which re-fetches
// the server readers (the older prop only re-rendered the failed payload, so a transient error needed a reload).
import { PageError } from "../../../../components/templates/page-error";
import { AUDIT_INTERNAL_TITLE } from "./labels";

export default function AuditInternalError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title={AUDIT_INTERNAL_TITLE} message="Data audit internal belum bisa dimuat." onRetry={retry} error={error} />;
}
