"use client";
// Error state of Piutang & Kewajiban Layanan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function KewajibanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Piutang & Kewajiban Layanan" message="Data kewajiban belum bisa dimuat." onRetry={retry} error={error} />;
}
