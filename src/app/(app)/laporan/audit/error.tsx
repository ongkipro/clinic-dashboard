"use client";
// Error state of Laporan Audit (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { ReportError } from "../_components/report-error";

export default function LaporanAuditError({ retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laporan Audit" retry={retry} />;
}
