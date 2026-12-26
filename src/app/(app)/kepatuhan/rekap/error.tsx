"use client";
// Error state of Rekap untuk Dinas (message + "Coba Lagi"); the error itself is not shown.
import { PageError } from "../../../../components/templates/page-error";

export default function RekapError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Rekap untuk Dinas" message="Rekap belum bisa dimuat." onRetry={retry} error={error} />;
}
