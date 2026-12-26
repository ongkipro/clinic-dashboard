"use client";
// Error state of any staff page without its own boundary (C-16 / G-22 / H-16; 10 State Copy Patterns: message + "Coba Lagi").
// Renders inside the shell (the (app) layout is outside this boundary); the error itself is never shown. Next 16 passes `retry`.
// The message says only what could not be loaded; after a form was sent ErrorState adds that it may be stored (ui/sent-note.tsx, HYG-AUDIT-95).
import { PageError } from "../../components/templates/page-error";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Halaman belum dapat ditampilkan" message="Data halaman ini belum bisa dimuat." onRetry={retry} error={error} />;
}
