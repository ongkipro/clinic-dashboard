import type { Metadata } from "next";
import { Suspense } from "react";
import { getAuth } from "../../../auth/instance";
import { IDLE_LOCK_MS } from "../../../auth/policy";
import { AccountCue } from "../account-cue";
import { AuthHeader } from "../auth-header";
import { SignOutLink } from "../sign-out-link";
import { UnlockForm } from "./unlock-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Layar Terkunci" };

export default function TerkunciPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader
          title="Layar terkunci"
          lead={`Tidak ada aktivitas selama ${IDLE_LOCK_MS / 60_000} menit. Masukkan kata sandi untuk melanjutkan.`}
        />
        <Suspense>
          <AccountCue auth={getAuth} />
        </Suspense>
        <UnlockForm />
        <SignOutLink prompt="Bukan Anda?" label="Keluar dan masuk sebagai pengguna lain" />
      </div>
    </main>
  );
}
