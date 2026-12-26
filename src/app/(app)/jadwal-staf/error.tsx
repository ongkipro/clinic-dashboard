"use client";
// Error state of Jadwal Staf and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5).
import { PageError } from "../../../components/templates/page-error";

export default function JadwalStafError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Jadwal Praktik" message="Jadwal staf belum bisa dimuat." onRetry={retry} error={error} />;
}
