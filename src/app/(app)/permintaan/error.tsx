"use client";
// Error state of Permintaan Klinis (10 State Copy Patterns: message + "Coba Lagi"); a change just sent may have been saved, so the copy says so (HYG-AUDIT-95).
import { PageError } from "../../../components/templates/page-error";

export default function PermintaanError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Permintaan Klinis" message="Permintaan belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
