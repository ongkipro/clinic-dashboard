"use client";
// Error state of Persetujuan Tindakan (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function PersetujuanTindakanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Persetujuan Tindakan" message="Persetujuan tindakan belum bisa dimuat." onRetry={retry} error={error} />;
}
