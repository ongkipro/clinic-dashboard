"use client";
// Error state of the Insiden pages (10 State Copy Patterns: message + "Coba Lagi").
import { PageError } from "../../../../components/templates/page-error";

export default function InsidenError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Insiden Keselamatan Pasien" message="Insiden belum bisa dimuat." onRetry={retry} error={error} />;
}
