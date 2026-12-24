import type { Metadata } from "next";
import { ResepsiPagiScene } from "../../../components/art/scenes";
import { EntryFrame } from "../entry-frame";
import { afterSignIn } from "../masuk/after";
import { needsChallenge } from "../step-guard";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verifikasi" };

export default async function VerifikasiPage() {
  await needsChallenge("/masuk");
  return (
    <EntryFrame
      scene={<ResepsiPagiScene className="block h-auto w-full" />}
      footer={
        <>
          {/* A full load (plain <a>), like every other session change on these screens. */}
          <p><a href="/masuk">Masuk dengan akun lain</a></p>
          <p><a href="/masuk/bantuan">Tidak bisa masuk?</a></p>
        </>
      }
    >
      {/* Where a person coming from an invitation returns to it: afterSignIn (G-30, HYG-AUDIT-69: no token in this URL). */}
      <VerifyForm next={afterSignIn} home="/masuk/dipulihkan" />
    </EntryFrame>
  );
}
