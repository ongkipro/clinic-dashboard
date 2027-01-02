import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { ClinicFrame } from "../clinic-frame";
import { afterSignIn } from "../masuk/after";
import { MoodProvider, Stage } from "../masuk/mood";
import { dayHour } from "../masuk/mood-word";
import { Reception } from "../masuk/reception";
import { needsChallenge } from "../step-guard";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verifikasi" };

export default async function VerifikasiPage() {
  await needsChallenge("/masuk");
  await connection();
  const hour = dayHour();
  return (
    <MoodProvider>
      <ClinicFrame
        room
        scene={
          <Stage hour={hour}>
            <Reception />
          </Stage>
        }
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
    </MoodProvider>
  );
}
