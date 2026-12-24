"use client";
// Error state of Pasien and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5).
import { PageError } from "../../../components/templates/page-error";

export default function PasienError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pasien" message="Data pasien belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
