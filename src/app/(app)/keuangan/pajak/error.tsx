"use client";
// Error state of Pajak (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function PajakError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pajak" message="Data pajak belum bisa dimuat." onRetry={retry} error={error} />;
}
