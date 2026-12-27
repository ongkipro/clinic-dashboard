import type { Metadata } from "next";
import { Suspense } from "react";
import { getAuth } from "../../../auth/instance";
import { PintuKhususScene } from "../../../components/art/scenes";
import { AccountCue } from "../account-cue";
import { ClinicFrame } from "../clinic-frame";
import { afterSignIn } from "../masuk/after";
import { SignOutLink } from "../sign-out-link";
import { hasAuthenticator, needsSession } from "../step-guard";
import { AlreadyOn } from "./already-on";
import { EnrolForm } from "./enrol-form";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default async function Aktifkan2faPage() {
  await needsSession(getAuth, "/masuk", "/terkunci");
  const on = await hasAuthenticator(getAuth, false);
  return (
    <ClinicFrame scene={<PintuKhususScene className="block h-auto w-full" />} footer={on ? undefined : <SignOutLink prompt="Belum bisa sekarang?" />}>
      {on ? <AlreadyOn home="/masuk/dipulihkan" security="/saya/keamanan" /> : (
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
      )}
    </ClinicFrame>
  );
}
