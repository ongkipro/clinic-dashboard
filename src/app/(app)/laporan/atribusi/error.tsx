"use client";
// Error state of Atribusi & Sumber Rujukan (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { ReportError } from "../_components/report-error";

export default function LaporanAtribusiError({ retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Atribusi & Sumber Rujukan" retry={retry} />;
}
