"use client";
// Error state of Templat Dokumen and Surat (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function TemplatError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Dokumen" message="Halaman belum bisa dimuat." onRetry={retry} error={error} />;
}
