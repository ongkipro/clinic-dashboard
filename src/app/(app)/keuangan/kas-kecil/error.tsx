"use client";
// The error of Kas Kecil.
import { PageError } from "../../../../components/templates/page-error";

export default function KasKecilError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Kas Kecil" message="Data kas kecil belum bisa dimuat." onRetry={retry} error={error} />;
}
