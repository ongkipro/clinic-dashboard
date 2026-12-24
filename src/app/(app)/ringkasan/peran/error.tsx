"use client";
// Error state of Ringkasan per peran (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. The route serves several role homes,
// so the title is the generic one (F1-24, UI-5).
import { PageError } from "../../../../components/templates/page-error";

export default function RingkasanPeranError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ringkasan" message="Ringkasan belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />;
}
