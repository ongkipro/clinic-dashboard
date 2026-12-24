"use client";
// Error state of Ringkasan Shift (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { PageError } from "../../../../components/templates/page-error";

export default function RingkasanShiftError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ringkasan Shift" message="Ringkasan shift belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />;
}
