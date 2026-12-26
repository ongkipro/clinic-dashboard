"use client";
// Error state of Pendampingan and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5).
import { PageError } from "../../../components/templates/page-error";

export default function PendampinganError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pendampingan" message="Pendampingan belum bisa dimuat." onRetry={retry} error={error} />;
}
