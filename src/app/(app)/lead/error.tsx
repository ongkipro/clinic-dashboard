"use client";
// Error state of Lead (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function LeadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Lead & Pipeline" message="Lead belum bisa dimuat." onRetry={retry} error={error} />;
}
