"use client";
import { ReportError } from "../_components/report-error";

export default function LabaCabangError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ReportError title="Laba per Cabang" retry={retry} error={error} />;
}
