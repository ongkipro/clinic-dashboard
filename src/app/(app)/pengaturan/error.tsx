"use client";
// Error state of Pengaturan (10 State Copy Patterns: message + "Coba Lagi"). Next 16
// passes `retry`; the error itself is not shown.
import { PageError } from "../../../components/templates/page-error";

export default function PengaturanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pengaturan" message="Pengaturan belum bisa dimuat." onRetry={retry} error={error} />;
}
