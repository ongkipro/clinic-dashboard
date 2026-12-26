"use client";
// Error state of Pemeriksaan Akses: without it the page would answer with the text of Log Audit above it.
import { PageError } from "../../../../components/templates/page-error";

export default function AccessCheckError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Pemeriksaan Akses Rekam Medis" message="Pemeriksaan akses belum bisa dimuat." onRetry={retry} error={error} />;
}
