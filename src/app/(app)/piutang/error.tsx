"use client";
// The error of the list or of one receivable beside it: the other one stays (10 State Copy Patterns: message + "Coba Lagi"); a change just sent may have been saved, so the copy says so (HYG-AUDIT-95).
import { PageError } from "../../../components/templates/page-error";

export default function PiutangError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Piutang & Refund" message="Data piutang belum bisa dimuat. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
