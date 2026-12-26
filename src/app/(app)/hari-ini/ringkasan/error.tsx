"use client";
// Error state of Ringkasan Shift (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function RingkasanShiftError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ringkasan Shift" message="Ringkasan shift belum bisa dimuat." onRetry={retry} error={error} />;
}
