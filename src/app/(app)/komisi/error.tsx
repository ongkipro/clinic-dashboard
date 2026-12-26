"use client";
// Error state of Komisi (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function KomisiError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Komisi" message="Data komisi belum bisa dimuat." onRetry={retry} error={error} />;
}
