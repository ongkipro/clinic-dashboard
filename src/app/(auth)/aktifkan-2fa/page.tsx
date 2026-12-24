import type { Metadata } from "next";
import { Suspense } from "react";
import { getAuth } from "../../../auth/instance";
import { PintuKhususScene } from "../../../components/art/scenes";
import { AccountCue } from "../account-cue";
import { EntryFrame } from "../entry-frame";
import { afterSignIn } from "../masuk/after";
import { SignOutLink } from "../sign-out-link";
import { needsSession } from "../step-guard";
import { EnrolForm } from "./enrol-form";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default async function Aktifkan2faPage() {
  await needsSession(getAuth, "/masuk");
  return (
    <EntryFrame scene={<PintuKhususScene className="block h-auto w-full" />} footer={<SignOutLink prompt="Belum bisa sekarang?" />}>
      <EnrolForm
        title="Aktifkan verifikasi dua langkah"
        lead="Peran Anda memakai aplikasi autentikator, supaya data pasien tidak bisa dibuka hanya dengan kata sandi. Siapkan ponsel Anda."
        account={
          <Suspense>
            <AccountCue auth={getAuth} />
          </Suspense>
        }
        next={afterSignIn}
        home="/masuk/dipulihkan"
      />
    </EntryFrame>
  );
}
