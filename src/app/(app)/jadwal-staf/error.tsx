"use client";
// Error state of Jadwal Staf and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5); nothing changed.
import { PageError } from "../../../components/templates/page-error";

export default function JadwalStafError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Jadwal Praktik" message="Jadwal staf belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
