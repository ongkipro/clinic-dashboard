"use client";
// The error of the invoice list or of one invoice beside it: the other one stays (10 State Copy Patterns; HYG-AUDIT-95, HYG-AUDIT-96).
import { PageError } from "../../../../components/templates/page-error";

export default function UtangError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Utang Pemasok" message="Data utang belum bisa dimuat." onRetry={retry} error={error} />;
}
