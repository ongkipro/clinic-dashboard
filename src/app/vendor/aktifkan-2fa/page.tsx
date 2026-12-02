import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountCue } from "../../(auth)/account-cue";
import { AuthHeader } from "../../(auth)/auth-header";
import { EnrolForm } from "../../(auth)/aktifkan-2fa/enrol-form";
import { SignOutLink } from "../../(auth)/sign-out-link";
import { vendorAuth } from "../_lib/server";
import s from "../../(auth)/auth.module.css";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default function VendorAktifkan2faPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader
          surface="vendor"
          title="Aktifkan verifikasi dua langkah"
          lead="Semua akun Tim Vendor wajib memakai aplikasi autentikator sebelum membuka Konsol Vendor. Siapkan aplikasinya di ponsel, lalu masukkan ulang kata sandi untuk mulai."
        />
        <Suspense>
          <AccountCue auth={vendorAuth} />
        </Suspense>
        <EnrolForm base="/vendor/api/auth" home="/vendor/tenant" />
        <SignOutLink base="/vendor/api/auth" to="/vendor/masuk" prompt="Belum bisa sekarang?" />
      </div>
    </main>
  );
}
