"use client";
// Error state of any staff page without its own boundary (C-16 / G-22 / H-16; 10 State Copy Patterns: message + "Coba Lagi").
// Renders inside the shell (the (app) layout is outside this boundary); the error itself is never shown. Next 16 passes `retry`.
import { ErrorState } from "../../components/ui/states";

export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Halaman belum dapat ditampilkan</h1>
      <ErrorState message="Data halaman ini belum dapat dimuat. Tidak ada yang berubah." onRetry={retry} />
    </main>
  );
}
