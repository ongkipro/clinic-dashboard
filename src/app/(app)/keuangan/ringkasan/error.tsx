"use client";
// Error state of Ringkasan Keuangan (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. The error's own text is never shown.
import { PageError } from "../../../../components/templates/page-error";

export default function RingkasanKeuanganError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ringkasan Keuangan" message="Ringkasan keuangan belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />;
}
