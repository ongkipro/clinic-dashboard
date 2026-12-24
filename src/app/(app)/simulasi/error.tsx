"use client";
// Error state of Simulasi Pembayaran (10 State Copy Patterns); nothing changed.
import { PageError } from "../../../components/templates/page-error";

export default function SimulasiError({ retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Simulasi Pembayaran" message="Simulasi belum dapat ditampilkan. Perubahan yang baru Anda kirim mungkin sudah tersimpan; periksa setelah Coba Lagi sebelum mengulangnya." onRetry={retry} />;
}
