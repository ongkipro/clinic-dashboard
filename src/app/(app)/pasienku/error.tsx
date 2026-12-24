"use client";
// Error state of Pasienku (10 State Copy Patterns: message + "Coba Lagi"); nothing changed.
import { PageError } from "../../../components/templates/page-error";

export default function PasienkuError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pasienku" message="Pasienku belum bisa dimuat. Tidak ada yang berubah." onRetry={retry} />;
}
