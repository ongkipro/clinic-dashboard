"use client";
// Error state of Persetujuan (10 State Copy Patterns: message + "Coba Lagi"). Next 16
// passes `retry` (stable since 16.3, node_modules/next/dist/docs error.md). The error
// itself is not shown (it may carry database detail).
import { PageError } from "../../../components/templates/page-error";

export default function PersetujuanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Persetujuan" message="Persetujuan belum bisa dimuat." onRetry={retry} error={error} />;
}
