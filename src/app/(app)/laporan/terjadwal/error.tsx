"use client";
// Error state of Kirim Laporan Terjadwal (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { ReportError } from "../_components/report-error";

export default function LaporanTerjadwalError({ retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Kirim Laporan Terjadwal" retry={retry} />;
}
