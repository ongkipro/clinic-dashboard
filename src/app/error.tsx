"use client";
// Root error state (G-22 / H-16, UI-5): a page with no nearer boundary (sign-in pages, the public site, the queue screen; the staff
// shell and the vendor console keep their own) fails in Bahasa Indonesia under the root layout (lang="id") instead of the framework's
// English screen. The error itself is never shown. Next 16 passes `retry`. "/" sends a signed-in user to their landing page, anyone
// else to /masuk.
// Only after a form was sent it says that the change may be stored (just-sent.ts, which this file brings to every page).
// Every page loads this file, the public ones too, so it writes out its classes instead of importing the shared state and Button: that import brought the staff menu and Radix, 40 to 50 kB, to every page.
import Link from "next/link";
import { FailureCode } from "../components/ui/failure-code";
import { SentNote } from "../components/ui/sent-note";

const BUTTON =
  "press inline-flex h-fit min-h-[44px] max-w-full shrink-0 cursor-pointer select-none items-center justify-center rounded-md px-5 py-2 text-center font-semibold whitespace-normal outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid min-h-dvh bg-[var(--bg-grouped)] min-[700px]:p-2">
      <div role="alert" className="grid content-center bg-card px-4 py-10 text-foreground min-[700px]:rounded-[14px] min-[700px]:shadow-[var(--shadow-panel)]">
        <div className="mx-auto w-full max-w-[26rem]">
          <span className="mb-5 grid size-14 place-items-center rounded-[28%] bg-tint-select text-primary">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-7"><path d="M3 12a9 9 0 0 1 15.3-6.4L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.3 6.4L3 16M3 21v-5h5" /></svg>
          </span>
          <h1 className="m-0 text-[1.75rem] font-bold leading-tight tracking-[-0.02em] text-balance">Halaman ini belum dapat ditampilkan</h1>
          <SentNote className="m-0 mt-3 text-muted-foreground text-pretty" />
          <div className="mt-6 flex flex-wrap gap-2 print:hidden">
            <button type="button" onClick={retry} className={`${BUTTON} border-0 bg-primary text-primary-foreground hover:bg-tint-active active:bg-tint-active`}>
              Coba Lagi
            </button>
            <Link href="/" prefetch={false} className={`${BUTTON} text-primary no-underline hover:bg-accent`}>
              Ke Halaman Utama
            </Link>
          </div>
          <div className="mt-6"><FailureCode error={error} /></div>
        </div>
      </div>
    </main>
  );
}
