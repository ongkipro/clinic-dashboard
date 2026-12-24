"use client";
// Error state of Ringkasan Admin Pusat (10 State Copy Patterns: message + "Coba Lagi"); nothing changed. The error itself is not shown (it may carry database detail).
import { PageError } from "../../../../components/templates/page-error";

export default function RingkasanAdminPusatError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ringkasan" message="Ringkasan Admin Pusat belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />;
}
