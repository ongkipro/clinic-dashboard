"use client";
// Error state of Permintaan Saya (10 State Copy Patterns); the error itself is never shown (it may carry database detail).
import { PageError } from "../../../../components/templates/page-error";

export default function PermintaanSayaError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Permintaan Saya" message="Permintaan Anda belum dapat ditampilkan. Muat ulang untuk melihat keadaan terbaru." onRetry={retry} />;
}
