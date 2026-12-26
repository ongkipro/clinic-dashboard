"use client";
// Error state of Master Layanan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function LayananError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Master Layanan" message="Master Layanan belum bisa dimuat." onRetry={retry} error={error} />;
}
