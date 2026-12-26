"use client";
// Error state of Kepatuhan (10 State Copy Patterns: message + "Coba Lagi"). Next 16 passes
// `retry`; the error itself is not shown.
import { PageError } from "../../../components/templates/page-error";

export default function KepatuhanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Kepatuhan & Pendapat Ahli" message="Register kepatuhan belum bisa dimuat." onRetry={retry} error={error} />;
}
