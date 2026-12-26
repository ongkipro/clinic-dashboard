"use client";
// Error state of Logbook (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function LogbookError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Logbook Alat, Sterilisasi & Limbah" message="Logbook belum bisa dimuat." onRetry={retry} error={error} />;
}
