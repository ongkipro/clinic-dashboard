"use client";
// Error state of Produk & Bahan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function KatalogError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Produk & Bahan" message="Katalog belum bisa dimuat." onRetry={retry} error={error} />;
}
