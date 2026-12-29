"use client";
// Error state of every console page without its own: one boundary, so a reader failure never falls to the framework's English screen (UI-5). Next 16
// passes `retry` (stable since 16.3).
import { FailedPage } from "./_lib/failed-page";

export default function VendorError({ error, retry }: { error: unknown; retry: () => void }) {
  return <FailedPage title="Halaman belum bisa dimuat" error={error} retry={retry} />;
}
