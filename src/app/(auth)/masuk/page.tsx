import type { Metadata } from "next";
import { Suspense } from "react";
import { MasukScene } from "../../../components/art/scenes";
import { AuthHeader } from "../auth-header";
import { SignInForm } from "./sign-in-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Masuk" };

// IAM-15 (W21 Minor-3): every clinic sign-in step ends on /masuk/dipulihkan, which shows a recovered holder its one-time notice and
// otherwise sends on to "/".
const AFTER_SIGN_IN = "/masuk/dipulihkan";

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
  return (
    <main className={s.screen}>
      <div className={`${s.panel} @container`}>
        <MasukScene className="[@media(max-height:699px)]:hidden" />
        <AuthHeader title="Masuk" lead="Gunakan akun staf dari undangan klinik Anda." />
        <Suspense>
          <Accepted searchParams={searchParams} />
        </Suspense>
        {/* G-30: a person coming from an invitation returns to it through /masuk/dipulihkan (INVITE_RETURN_COOKIE; HYG-AUDIT-69:
            the token no longer rides in ?undangan=). */}
        <SignInForm home={AFTER_SIGN_IN} />
        {/* IAM-15: no self-service recovery; the clinic's Owner issues a recovery link (Staf › Pemulihan Akses). */}
        <p className={s.hint}>Lupa kata sandi atau kehilangan aplikasi autentikator? Hubungi Owner klinik Anda.</p>
      </div>
    </main>
  );
}
