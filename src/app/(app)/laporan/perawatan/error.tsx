"use client";
// Error state of Laporan Perawatan (10 State Copy Patterns: message + "Coba Lagi").
import { ReportError } from "../_components/report-error";

export default function PerawatanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laporan Perawatan" retry={retry} error={error} />;
}
