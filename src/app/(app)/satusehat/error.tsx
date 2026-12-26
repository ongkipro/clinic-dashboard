"use client";
// Error state of SATUSEHAT (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function SatusehatError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="SATUSEHAT" message="Status SATUSEHAT belum bisa dimuat." onRetry={retry} error={error} />;
}
