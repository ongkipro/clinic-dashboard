"use client";
// Error state of Pasienku (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../components/templates/page-error";

export default function PasienkuError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pasienku" message="Pasienku belum bisa dimuat." onRetry={retry} error={error} />;
}
