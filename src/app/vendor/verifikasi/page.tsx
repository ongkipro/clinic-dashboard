import type { Metadata } from "next";
import Link from "next/link";
import { EntryFrame } from "../../(auth)/entry-frame";
import { needsChallenge } from "../../(auth)/step-guard";
import { VerifyForm } from "../../(auth)/verifikasi/verify-form";
import { DeretKlinikScene } from "../_lib/scene";

export const metadata: Metadata = { title: "Verifikasi" };

export default async function VendorVerifikasiPage() {
  await needsChallenge("/vendor/masuk");
  return (
    <EntryFrame
      surface="vendor"
      scene={<DeretKlinikScene className="block h-auto w-full" />}
      footer={
        <>
          <p><Link href="/vendor/masuk" prefetch={false}>Masuk dengan akun lain</Link></p>
          <p><Link href="/vendor/masuk/bantuan" prefetch={false}>Tidak bisa masuk?</Link></p>
        </>
      }
    >
      <VerifyForm base="/vendor/api/auth" home="/vendor" signIn="/vendor/masuk" renew="/vendor/masuk/autentikator-baru" />
    </EntryFrame>
  );
}
