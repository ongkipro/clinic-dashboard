"use client";
// Error state of Stok (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function StokError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Stok" message="Data stok belum bisa dimuat." onRetry={retry} error={error} />;
}
