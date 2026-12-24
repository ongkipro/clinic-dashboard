"use client";
// Error state of Antrean and the pages under it (10 State Copy Patterns: message + "Coba Lagi"; UI-5).
import { PageError } from "../../../components/templates/page-error";

export default function AntreanError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Antrean" message="Antrean belum bisa dimuat. Tekan Coba Lagi. Bila tadi Anda menyimpan sesuatu, periksa dulu apakah sudah masuk sebelum mengulang." onRetry={retry} />;
}
