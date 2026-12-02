// Konsol Vendor sign-in (SEC-21): the vendor host's own auth API and cookies. A clinic
// session is never accepted here, and this session is never accepted by the clinic app.
import type { Metadata } from "next";
import { AuthHeader } from "../../(auth)/auth-header";
import { SignInForm } from "../../(auth)/masuk/sign-in-form";
import s from "../../(auth)/auth.module.css";

export const metadata: Metadata = { title: "Masuk" };

export default function VendorMasukPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader surface="vendor" title="Masuk" lead="Untuk Tim Vendor. Wajib verifikasi dua langkah." />
        <SignInForm base="/vendor/api/auth" home="/vendor/tenant" verify="/vendor/verifikasi" />
        {/* IAM-15: no self-service recovery; a platform owner handles a vendor account's recovery. */}
        <p className={s.hint}>Lupa kata sandi atau kehilangan aplikasi autentikator? Hubungi Pemilik Platform.</p>
      </div>
    </main>
  );
}
