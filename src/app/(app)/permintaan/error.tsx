"use client";
// Error state of Permintaan Klinis (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function PermintaanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Permintaan Klinis" message="Permintaan belum bisa dimuat." onRetry={retry} error={error} />;
}
