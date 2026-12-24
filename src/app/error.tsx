"use client";
// Root error state (G-22 / H-16, UI-5): a page with no nearer boundary (sign-in pages, the public site, the queue screen; the staff
// shell and the vendor console keep their own) fails in Bahasa Indonesia under the root layout (lang="id") instead of the framework's
// English screen. The error itself is never shown. Next 16 passes `retry`. "/" sends a signed-in user to their landing page, anyone
// else to /masuk.
// The text never says that nothing changed: only the answer of a save may have been lost.
// Every page loads this file, the public ones too, so it writes out its classes instead of importing the shared state and Button: that import brought the staff menu and Radix, 40 to 50 kB, to every page.
import Link from "next/link";

const BUTTON =
  "press inline-flex h-fit min-h-[44px] max-w-full shrink-0 cursor-pointer select-none items-center justify-center rounded-md px-5 py-2 text-center font-semibold whitespace-normal outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export default function RootError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid min-h-dvh bg-[var(--bg-grouped)] min-[700px]:p-2">
      <div role="alert" className="grid content-center bg-card px-4 py-10 text-foreground min-[700px]:rounded-[14px] min-[700px]:shadow-[var(--shadow-panel)]">
        <div className="mx-auto w-full max-w-[26rem]">
          <svg viewBox="0 0 96 72" fill="none" aria-hidden="true" focusable="false" className="mb-6 block h-auto w-[min(168px,45vw)] forced-colors:hidden">
            <ellipse cx="48" cy="66" rx="44" ry="4" fill="var(--tint-soft)" />
            <path d="M46 12V4" stroke="var(--tint-done)" strokeWidth="3" strokeLinecap="round" />
            <path d="M28 34a18 18 0 0 1 36 0v4H28Z" fill="var(--tint)" />
            <path d="M34 38h24l4 28H30Z" fill="var(--tint-soft)" />
            <path d="M46 38v22M46 60h26a6 6 0 0 0 6-6v-6" stroke="var(--tint-done)" strokeWidth="3" strokeLinecap="round" />
            <path d="M74 34v10M82 34v10M70 44h16v4a8 8 0 0 1-16 0Z" stroke="var(--tint)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
          <h1 className="m-0 text-[1.75rem] font-bold leading-tight tracking-[-0.02em] text-balance">Halaman ini belum dapat ditampilkan</h1>
          <p className="m-0 mt-3 text-muted-foreground text-pretty">Coba lagi. Kalau tadi Anda menyimpan sesuatu, periksa dulu hasilnya.</p>
          <div className="mt-6 flex flex-wrap gap-2 print:hidden">
            <button type="button" onClick={retry} className={`${BUTTON} border-0 bg-primary text-primary-foreground hover:bg-tint-active active:bg-tint-active`}>
              Coba Lagi
            </button>
            <Link href="/" prefetch={false} className={`${BUTTON} text-primary no-underline hover:bg-accent`}>
              Ke Halaman Utama
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
