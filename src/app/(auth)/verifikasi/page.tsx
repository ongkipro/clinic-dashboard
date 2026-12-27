import type { Metadata } from "next";
import Link from "next/link";
import { ResepsiPagiScene } from "../../../components/art/scenes";
import { ClinicFrame } from "../clinic-frame";
import { afterSignIn } from "../masuk/after";
import { needsChallenge } from "../step-guard";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verifikasi" };

export default async function VerifikasiPage() {
  await needsChallenge("/masuk");
  return (
    <ClinicFrame
      scene={<ResepsiPagiScene className="block h-auto w-full" />}
      footer={
        <>
          <p><Link href="/masuk" prefetch={false}>Masuk dengan akun lain</Link></p>
          <p><Link href="/masuk/bantuan" prefetch={false}>Tidak bisa masuk?</Link></p>
        </>
      }
    >
      {/* Where a person coming from an invitation returns to it: afterSignIn (G-30, HYG-AUDIT-69: no token in this URL). */}
      <VerifyForm next={afterSignIn} home="/masuk/dipulihkan" />
    </ClinicFrame>
  );
}
