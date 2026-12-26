"use client";
// Error state of Tagihan Server (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function TagihanServerError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Tagihan Server" message="Tagihan server belum bisa dimuat." onRetry={retry} error={error} />;
}
