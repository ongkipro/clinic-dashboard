"use client";
// Error state of Kampanye & Segmen (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function KampanyeError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Kampanye & Segmen" message="Kampanye belum bisa dimuat." onRetry={retry} error={error} />;
}
