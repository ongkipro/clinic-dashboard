"use client";
// Error state of Keluhan (10 State Copy Patterns: message + "Coba Lagi"). A page can also fail right after a saved change, so the text does not say that nothing changed.
import { PageError } from "../../../components/templates/page-error";

export default function KeluhanError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Keluhan" message="Keluhan belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
