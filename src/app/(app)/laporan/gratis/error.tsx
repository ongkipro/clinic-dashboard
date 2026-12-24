"use client";
import { ReportError } from "../_components/report-error";

export default function LaporanGratisError({ retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Tindakan & Produk Gratis" retry={retry} />;
}
