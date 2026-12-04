// Konsol Vendor sign-in (SEC-21): the vendor host's own auth API and cookies. A clinic
// session is never accepted here, and this session is never accepted by the clinic app.
import type { Metadata } from "next";
import { AuthHeader } from "../../(auth)/auth-header";
import { SignInForm } from "../../(auth)/masuk/sign-in-form";
import s from "../../(auth)/auth.module.css";

export const metadata: Metadata = { title: "Masuk" };

// HYG-AUDIT-50: after accepting a Tim Vendor invitation the person lands here with a confirmation (as the clinic /masuk).
export default async function VendorMasukPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const accepted = (await searchParams).undangan === "diterima";
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader surface="vendor" title="Masuk" lead="Untuk Tim Vendor. Wajib verifikasi dua langkah." />
        {accepted && (
          <p className={s.success} role="status">
            Undangan diterima. Masuk dengan email dan kata sandi baru Anda.
          </p>
        )}
        <SignInForm base="/vendor/api/auth" home="/vendor/tenant" verify="/vendor/verifikasi" />
        {/* IAM-15: no self-service recovery; a platform owner handles a vendor account's recovery. */}
        <p className={s.hint}>Lupa kata sandi atau kehilangan aplikasi autentikator? Hubungi Pemilik Platform.</p>
      </div>
    </main>
  );
}
