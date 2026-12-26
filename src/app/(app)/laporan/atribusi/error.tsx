"use client";
// Error state of Atribusi & Sumber Rujukan (10 State Copy Patterns: message + "Coba Lagi").
import { ReportError } from "../_components/report-error";

export default function LaporanAtribusiError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Atribusi & Sumber Rujukan" retry={retry} error={error} />;
}
