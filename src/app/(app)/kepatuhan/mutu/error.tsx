"use client";
// Error state of Mutu Layanan (message + "Coba Lagi"); the error itself is not shown.
import { PageError } from "../../../../components/templates/page-error";

export default function MutuError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Mutu Layanan" message="Hasil mutu belum bisa dimuat." onRetry={retry} error={error} />;
}
