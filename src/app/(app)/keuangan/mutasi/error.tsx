"use client";
// Error state of Mutasi Pembayaran (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";
import { MUTASI_TITLE } from "./labels";

export default function MutasiError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title={MUTASI_TITLE} message="Mutasi pembayaran belum bisa dimuat." onRetry={retry} error={error} />;
}
