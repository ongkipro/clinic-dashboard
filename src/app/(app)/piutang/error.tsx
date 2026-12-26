"use client";
// The error of the list or of one receivable beside it: the other one stays (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function PiutangError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Piutang & Refund" message="Data piutang belum bisa dimuat." onRetry={retry} error={error} />;
}
