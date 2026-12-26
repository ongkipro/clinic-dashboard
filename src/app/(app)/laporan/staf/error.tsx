"use client";
// Error state of Laporan Staf (10 State Copy Patterns: message + "Coba Lagi").
import { ReportError } from "../_components/report-error";

export default function StafError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laporan Staf" retry={retry} error={error} />;
}
