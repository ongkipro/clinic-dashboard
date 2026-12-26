"use client";
// Error state of Shift Kasir (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function TutupKasirError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Shift Kasir" message="Data shift belum bisa dimuat." onRetry={retry} error={error} />;
}
