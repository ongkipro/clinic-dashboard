"use client";
// Error state of Ringkasan Owner and its branch pages (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { PageError } from "../../../../components/templates/page-error";

export default function RingkasanOwnerError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ringkasan Owner" message="Ringkasan belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />;
}
