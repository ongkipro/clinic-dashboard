import type { Metadata } from "next";
import { Suspense } from "react";
import { getAuth } from "../../../auth/instance";
import { AccountCue } from "../account-cue";
import { SignOutLink } from "../sign-out-link";
import { needsSession } from "../step-guard";
import { EnrolForm } from "./enrol-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default async function Aktifkan2faPage() {
  await needsSession(getAuth, "/masuk");
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <EnrolForm
          lead="Peran Anda wajib memakai aplikasi autentikator. Siapkan aplikasinya di ponsel (misalnya Google Authenticator), lalu masukkan ulang kata sandi untuk mulai."
          account={
            <Suspense>
              <AccountCue auth={getAuth} />
            </Suspense>
          }
          home="/masuk/dipulihkan"
        />
        <SignOutLink prompt="Belum bisa sekarang?" />
      </div>
    </main>
  );
}
