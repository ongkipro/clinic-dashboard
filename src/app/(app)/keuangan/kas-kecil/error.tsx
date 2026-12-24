"use client";
// The error of Kas Kecil: a change just sent may have been saved, so the copy says so (HYG-AUDIT-95).
import { PageError } from "../../../../components/templates/page-error";

export default function KasKecilError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Kas Kecil" message="Data kas kecil belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
