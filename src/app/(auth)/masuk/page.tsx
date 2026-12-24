import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ResepsiPagiScene } from "../../../components/art/scenes";
import { EntryFrame } from "../entry-frame";
import { EntryNotice } from "../entry-notice";
import { demoUrl } from "../../klinikmu/_site";
import { afterSignIn } from "./after";
import { SignInForm } from "./sign-in-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Masuk" };

// After accepting an invitation (UX-3) the person lands here with a confirmation.
async function Accepted({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  if (q.pulihkan === "selesai") {
    // IAM-15: after a recovery link was used (src/app/(auth)/masuk/pulihkan).
    return (
      <p className={s.success} role="status">
        Akses dipulihkan. Masuk dengan kata sandi baru, lalu pasang aplikasi autentikator yang baru.
      </p>
    );
  }
  return q.undangan === "diterima" ? (
    <p className={s.success} role="status">
      Undangan diterima. Masuk dengan email dan kata sandi baru Anda.
    </p>
  ) : null;
}

export default function MasukPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const demo = demoUrl();
  return (
    <EntryFrame
      scene={<ResepsiPagiScene className="block h-auto w-full" />}
      title="Masuk"
      lead="Gunakan akun staf dari undangan klinik Anda."
      footer={
        <>
          {/* IAM-15: no self-service recovery; the help page names who gives access back. */}
          <p>
            <Link href="/masuk/bantuan" prefetch={false}>Tidak bisa masuk?</Link>
          </p>
          {demo && (
            <p>
              Klinik Anda belum memakai KlinikMu? <a href={demo}>Ajukan demo</a>
            </p>
          )}
        </>
      }
    >
      <Suspense>
        <Accepted searchParams={searchParams} />
      </Suspense>
      <Suspense>
        <EntryNotice />
      </Suspense>
      {/* G-30: a person coming from an invitation returns to it (afterSignIn, INVITE_RETURN_COOKIE; HYG-AUDIT-69: the token no longer rides
          in ?undangan=). /masuk/dipulihkan is the same way for a browser that got no answer. */}
      <SignInForm next={afterSignIn} home="/masuk/dipulihkan" />
    </EntryFrame>
  );
}
