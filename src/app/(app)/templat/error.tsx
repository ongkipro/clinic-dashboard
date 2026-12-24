"use client";
// Error state of Templat Dokumen and Surat (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { PageError } from "../../../components/templates/page-error";

export default function TemplatError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Dokumen" message="Halaman belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
