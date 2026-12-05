import type { Metadata } from "next";
import { Suspense } from "react";
import { getAuth } from "../../../auth/instance";
import { AccountCue } from "../account-cue";
import { AuthHeader } from "../auth-header";
import { SignOutLink } from "../sign-out-link";
import { EnrolForm } from "./enrol-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default function Aktifkan2faPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader
          title="Aktifkan verifikasi dua langkah"
          lead="Peran Anda wajib memakai aplikasi autentikator. Siapkan aplikasinya di ponsel (misalnya Google Authenticator), lalu masukkan ulang kata sandi untuk mulai."
        />
        <Suspense>
          <AccountCue auth={getAuth} />
        </Suspense>
        <EnrolForm home="/masuk/dipulihkan" />
        <SignOutLink prompt="Belum bisa sekarang?" />
      </div>
    </main>
  );
}
