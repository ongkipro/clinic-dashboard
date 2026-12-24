"use client";
// Error state of Ringkasan CS (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. The error's own text is never shown.
import { PageError } from "../../../../components/templates/page-error";

export default function RingkasanCsError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ringkasan CS" message="Ringkasan CS belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />;
}
