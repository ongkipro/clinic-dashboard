"use client";
// Error state of Laporan Audit (10 State Copy Patterns: message + "Coba Lagi").
import { ReportError } from "../_components/report-error";

export default function LaporanAuditError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laporan Audit" retry={retry} error={error} />;
}
