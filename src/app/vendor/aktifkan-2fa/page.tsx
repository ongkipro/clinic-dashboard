import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountCue } from "../../(auth)/account-cue";
import { AlreadyOn } from "../../(auth)/aktifkan-2fa/already-on";
import { EnrolForm } from "../../(auth)/aktifkan-2fa/enrol-form";
import { EntryFrame } from "../../(auth)/entry-frame";
import { SignOutLink } from "../../(auth)/sign-out-link";
import { hasAuthenticator, needsSession } from "../../(auth)/step-guard";
import { PintuKhususScene } from "../_lib/scene";
import { vendorAuth } from "../_lib/server";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default async function VendorAktifkan2faPage() {
  await needsSession(vendorAuth, "/vendor/masuk");
  const on = await hasAuthenticator(vendorAuth, false);
  return (
    <EntryFrame
      surface="vendor"
      scene={<PintuKhususScene className="block h-auto w-full" />}
      footer={on ? undefined : <SignOutLink base="/vendor/api/auth" to="/vendor/masuk" prompt="Belum bisa sekarang?" />}
    >
      {on ? <AlreadyOn home="/vendor" security="/vendor/keamanan" /> : (
        <EnrolForm
          title="Aktifkan verifikasi dua langkah"
          lead="Setiap anggota tim KlinikMu memakai aplikasi autentikator sebelum membuka konsol. Siapkan ponsel Anda."
          account={
            <Suspense>
              <AccountCue auth={vendorAuth} />
            </Suspense>
          }
          base="/vendor/api/auth"
          home="/vendor"
        />
      )}
    </EntryFrame>
  );
}
