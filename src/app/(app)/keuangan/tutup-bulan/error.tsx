"use client";
// Error state of Tutup Bulan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function TutupBulanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Tutup Bulan" message="Daftar periksa belum bisa dimuat." onRetry={retry} error={error} />;
}
