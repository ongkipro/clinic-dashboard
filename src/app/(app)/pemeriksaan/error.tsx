"use client";
// Error state of Pemeriksaan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function PemeriksaanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pemeriksaan" message="Pemeriksaan belum bisa dimuat." onRetry={retry} error={error} />;
}
