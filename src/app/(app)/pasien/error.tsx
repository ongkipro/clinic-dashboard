"use client";
// Error state of Pasien and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5).
import { PageError } from "../../../components/templates/page-error";

export default function PasienError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pasien" message="Data pasien belum bisa dimuat." onRetry={retry} error={error} />;
}
