"use client";
import { PageError } from "../../../components/templates/page-error";

export default function CekOnlineError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Cek Kondisi Online" message="Cek kondisi belum bisa dimuat." onRetry={retry} error={error} />;
}
