"use client";
// Error state of Laporan Marketing (10 State Copy Patterns: message + "Coba Lagi").
import { ReportError } from "../_components/report-error";

export default function MarketingError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laporan Marketing" retry={retry} error={error} />;
}
