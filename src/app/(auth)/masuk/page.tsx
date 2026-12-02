import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthHeader } from "../auth-header";
import { SignInForm } from "./sign-in-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Masuk" };

// After accepting an invitation (UX-3) the person lands here with a confirmation.
async function Accepted({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  return q.undangan === "diterima" ? (
    <p className={s.success} role="status">
      Undangan diterima. Masuk dengan email dan kata sandi baru Anda.
    </p>
  ) : null;
}

export default function MasukPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader title="Masuk" lead="Gunakan akun staf dari undangan klinik Anda." />
        <Suspense>
          <Accepted searchParams={searchParams} />
        </Suspense>
        <SignInForm />
        {/* IAM-15: no self-service recovery; the clinic's Owner approves an account recovery. */}
        <p className={s.hint}>Lupa kata sandi atau kehilangan aplikasi autentikator? Hubungi Owner klinik Anda.</p>
      </div>
    </main>
  );
}
