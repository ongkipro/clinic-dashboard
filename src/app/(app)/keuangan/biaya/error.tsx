"use client";
// The error of the list or of one expense beside it: the other one stays (10 State Copy Patterns: message + "Coba Lagi"); a change just sent may have been saved, so the copy says so (HYG-AUDIT-95).
import { PageError } from "../../../../components/templates/page-error";

export default function BiayaError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Biaya Operasional & Kas Kecil" message="Data biaya belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
