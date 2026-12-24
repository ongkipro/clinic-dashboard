import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountCue } from "../../(auth)/account-cue";
import { EnrolForm } from "../../(auth)/aktifkan-2fa/enrol-form";
import { SignOutLink } from "../../(auth)/sign-out-link";
import { needsSession } from "../../(auth)/step-guard";
import { vendorAuth } from "../_lib/server";
import s from "../../(auth)/auth.module.css";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default async function VendorAktifkan2faPage() {
  await needsSession(vendorAuth, "/vendor/masuk");
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <EnrolForm
          surface="vendor"
          lead="Semua akun Tim Vendor wajib memakai aplikasi autentikator sebelum membuka Konsol Vendor. Siapkan aplikasinya di ponsel, lalu masukkan ulang kata sandi untuk mulai."
          account={
            <Suspense>
              <AccountCue auth={vendorAuth} />
            </Suspense>
          }
          base="/vendor/api/auth"
          home="/vendor/tenant"
        />
        <SignOutLink base="/vendor/api/auth" to="/vendor/masuk" prompt="Belum bisa sekarang?" />
      </div>
    </main>
  );
}
