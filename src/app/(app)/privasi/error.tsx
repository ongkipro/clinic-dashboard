"use client";
// Error state of Privasi & Persetujuan and Permintaan Data Pasien (10 State Copy Patterns: message + "Coba Lagi");
// nothing changed. Next 16 passes `retry`, which re-fetches the page.
import { ErrorState } from "../../../components/ui/states";

export default function PrivasiError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Privasi & Persetujuan</h1>
      <ErrorState message="Register privasi belum dapat ditampilkan. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
