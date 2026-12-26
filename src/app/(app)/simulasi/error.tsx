"use client";
// Error state of Simulasi Pembayaran (10 State Copy Patterns).
import { PageError } from "../../../components/templates/page-error";

export default function SimulasiError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Simulasi Pembayaran" message="Simulasi belum bisa dimuat." onRetry={retry} error={error} />;
}
