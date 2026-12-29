"use client";
// Error state of Konsol Vendor › Tenant. Next 16 passes `retry` (stable since 16.3).
import { FailedPage } from "../_lib/failed-page";

export default function TenantError({ error, retry }: { error: unknown; retry: () => void }) {
  return <FailedPage title="Klinik" said="Daftar klinik belum bisa dimuat." error={error} retry={retry} />;
}
