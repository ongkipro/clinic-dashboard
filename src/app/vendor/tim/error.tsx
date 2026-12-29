"use client";
// Error state of Tim. Next 16 passes `retry` (stable since 16.3).
import { FailedPage } from "../_lib/failed-page";

export default function TimError({ error, retry }: { error: unknown; retry: () => void }) {
  return <FailedPage title="Tim" said="Daftar tim belum bisa dimuat." error={error} retry={retry} />;
}
