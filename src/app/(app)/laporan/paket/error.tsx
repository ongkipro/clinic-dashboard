"use client";
import { ReportError } from "../_components/report-error";

export default function LaporanPaketError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laporan Paket" retry={retry} error={error} />;
}
