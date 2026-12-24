"use client";
// Error state of Data Staf (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { PageError } from "../../../components/templates/page-error";

export default function StafError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Data Staf" message="Data staf belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
