"use client";
// Error state of Jurnal & Buku Besar (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function BukuBesarError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Jurnal & Buku Besar" message="Buku besar belum bisa dimuat." onRetry={retry} error={error} />;
}
