"use client";
// Error state of Hari Ini and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5).
import { PageError } from "../../../components/templates/page-error";

export default function HariIniError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Hari Ini" message="Papan Hari Ini belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
