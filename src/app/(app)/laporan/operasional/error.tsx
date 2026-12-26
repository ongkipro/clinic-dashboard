"use client";
// Error state of Laporan Operasional (10 State Copy Patterns: message + "Coba Lagi").
import { ReportError } from "../_components/report-error";

export default function OperasionalError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laporan Operasional" retry={retry} error={error} />;
}
