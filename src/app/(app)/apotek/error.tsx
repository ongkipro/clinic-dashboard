"use client";
// Error state of Siapkan & Serahkan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function ApotekError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Apotek" message="Daftar apotek belum bisa dimuat." onRetry={retry} error={error} />;
}
