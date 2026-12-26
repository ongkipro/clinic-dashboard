"use client";
// The error of Biaya Rutin.
import { PageError } from "../../../../components/templates/page-error";

export default function BiayaRutinError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Biaya Rutin" message="Biaya rutin belum bisa dimuat." onRetry={retry} error={error} />;
}
