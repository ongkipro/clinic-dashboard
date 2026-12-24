import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountCue } from "../../(auth)/account-cue";
import { EnrolForm } from "../../(auth)/aktifkan-2fa/enrol-form";
import { EntryFrame } from "../../(auth)/entry-frame";
import { SignOutLink } from "../../(auth)/sign-out-link";
import { needsSession } from "../../(auth)/step-guard";
import { PintuKhususScene } from "../_lib/scene";
import { vendorAuth } from "../_lib/server";

export const metadata: Metadata = { title: "Aktifkan Verifikasi Dua Langkah" };

export default async function VendorAktifkan2faPage() {
  await needsSession(vendorAuth, "/vendor/masuk");
  return (
    <EntryFrame
      surface="vendor"
      scene={<PintuKhususScene className="block h-auto w-full" />}
      footer={<SignOutLink base="/vendor/api/auth" to="/vendor/masuk" prompt="Belum bisa sekarang?" />}
    >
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
    </EntryFrame>
  );
}
