"use client";
// Error state of Otomasi (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function OtomasiError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Otomasi, Pengingat & Aftercare" message="Otomasi belum bisa dimuat." onRetry={retry} error={error} />;
}
