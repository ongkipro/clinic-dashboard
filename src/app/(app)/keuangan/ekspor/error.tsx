"use client";
// Error state of Ekspor Keuangan (10 State Copy Patterns: message + "Coba Lagi") (F1-24, UI-5); numbers are saved here, so it claims nothing about a save.
import { PageError } from "../../../../components/templates/page-error";

export default function EksporKeuanganError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Ekspor Keuangan" message="Daftar ekspor belum bisa dimuat." onRetry={retry} error={error} />;
}
