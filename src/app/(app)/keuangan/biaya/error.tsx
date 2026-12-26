"use client";
// The error of the list or of one expense beside it: the other one stays (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function BiayaError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Biaya Operasional & Kas Kecil" message="Data biaya belum bisa dimuat." onRetry={retry} error={error} />;
}
