"use client";
// Error state of Pesan (10 State Copy Patterns: message + "Coba Lagi"). It also replaces a thread that failed to load after a send.
import { PageError } from "../../../components/templates/page-error";

export default function PesanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pesan" message="Pesan belum bisa dimuat." onRetry={retry} error={error} />;
}
