"use client";
// Error state of Konsol Vendor › Kesehatan Sistem. Next 16 passes `retry` (stable since 16.3).
import { FailedPage } from "../_lib/failed-page";

export default function KesehatanError({ error, retry }: { error: unknown; retry: () => void }) {
  return <FailedPage title="Kesehatan Sistem" said="Data kesehatan belum bisa dimuat." error={error} retry={retry} />;
}
