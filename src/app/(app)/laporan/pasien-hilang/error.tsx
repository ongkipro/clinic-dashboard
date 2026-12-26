"use client";
import { ReportError } from "../_components/report-error";

export default function PasienHilangError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Pasien yang Hilang" retry={retry} error={error} />;
}
