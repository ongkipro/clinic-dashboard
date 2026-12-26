"use client";
// Error state of the Kasir (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function KasirError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Kasir" message="Kasir belum bisa dimuat." onRetry={retry} error={error} />;
}
