"use client";
// The error of Biaya Rutin: a change just sent may have been saved, so the copy says so (HYG-AUDIT-95).
import { PageError } from "../../../../components/templates/page-error";

export default function BiayaRutinError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Biaya Rutin" message="Biaya rutin belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
