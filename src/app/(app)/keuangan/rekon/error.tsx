"use client";
// Error state of Rekonsiliasi (10 State Copy Patterns: message + "Coba Lagi"). PARKED with page.tsx (target: src/app/(app)/keuangan/rekon/error.tsx).
import { PageError } from "../../../../components/templates/page-error";

export default function RekonError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Rekonsiliasi" message="Rekonsiliasi belum bisa dimuat." onRetry={retry} error={error} />;
}
