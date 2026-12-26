"use client";
// Error state of Pelimpahan Tindakan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function PelimpahanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pelimpahan Tindakan" message="Pelimpahan belum bisa dimuat." onRetry={retry} error={error} />;
}
