"use client";
// Root error state (G-22 / H-16, UI-5): a page with no nearer boundary (sign-in pages, the public site, the queue screen; the staff
// shell and the vendor console keep their own) fails in Bahasa Indonesia under the root layout (lang="id") instead of the framework's
// English screen. The error itself is never shown. Next 16 passes `retry`. "/" sends a signed-in user to their landing page, anyone
// else to /masuk.
import Link from "next/link";
import { buttonVariants } from "../components/ui/button";
import { ErrorState } from "../components/ui/states";

export default function RootError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-[560px] content-center gap-4 p-4">
      <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Terjadi kesalahan</h1>
      <ErrorState message="Halaman ini belum dapat ditampilkan. Tidak ada yang berubah." onRetry={retry} />
      <Link href="/" prefetch={false} className={`${buttonVariants({ variant: "plain" })} justify-self-start no-underline`}>
        Kembali ke Halaman Utama
      </Link>
    </main>
  );
}
