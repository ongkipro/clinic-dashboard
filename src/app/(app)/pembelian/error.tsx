"use client";
// Error state of Pembelian (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function PembelianError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pembelian" message="Pembelian belum bisa dimuat." onRetry={retry} error={error} />;
}
