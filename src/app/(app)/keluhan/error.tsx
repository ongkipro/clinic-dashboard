"use client";
// Error state of Keluhan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function KeluhanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Keluhan" message="Keluhan belum bisa dimuat." onRetry={retry} error={error} />;
}
