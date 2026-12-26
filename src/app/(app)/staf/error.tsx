"use client";
// Error state of Data Staf (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function StafError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Data Staf" message="Data staf belum bisa dimuat." onRetry={retry} error={error} />;
}
