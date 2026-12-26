"use client";
// Error state of Privasi & Persetujuan and Permintaan Data Pasien (10 State Copy Patterns: message + "Coba Lagi");
// nothing changed. Next 16 passes `retry`, which re-fetches the page.
import { PageError } from "../../../components/templates/page-error";

export default function PrivasiError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Privasi & Persetujuan" message="Register privasi belum bisa dimuat." onRetry={retry} error={error} />;
}
