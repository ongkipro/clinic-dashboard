// Not found on the app host (G-22 / H-16, UI-5): an unknown clinic path, or notFound() from a
// page without a nearer not-found, shows this page in Bahasa Indonesia under the root layout
// (lang="id") instead of the framework's English 404. It needs no JavaScript: the link is a
// plain anchor, so it also works where the prerendered copy's scripts carry no CSP nonce.
// "/" sends a signed-in user on to their role's landing page, and anyone else to /masuk.
// The vendor console and the public site keep their own not-found pages.
import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "../components/ui/button";
import { PRODUCT } from "../lib/product";

export const metadata: Metadata = {
  title: `Halaman tidak ditemukan — ${PRODUCT}`,
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-[560px] content-center gap-4 p-4">
      <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground">Halaman tidak ditemukan</h1>
      <p className="m-0 text-sm text-muted-foreground">
        Alamat ini tidak ada atau sudah dipindahkan. Periksa tautannya, atau kembali ke halaman utama Anda.
      </p>
      <Link href="/" prefetch={false} className={`${buttonVariants({ variant: "default" })} justify-self-start no-underline`}>
        Kembali ke Halaman Utama
      </Link>
    </main>
  );
}
