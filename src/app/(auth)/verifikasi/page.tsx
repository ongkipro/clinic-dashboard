import type { Metadata } from "next";
import { needsChallenge } from "../step-guard";
import { VerifyForm } from "./verify-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Verifikasi" };

export default async function VerifikasiPage() {
  await needsChallenge("/masuk");
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        {/* Every clinic sign-in step ends on /masuk/dipulihkan; a person coming from an invitation returns to it from there
            (G-30, HYG-AUDIT-69: no token in this URL). */}
        <VerifyForm home="/masuk/dipulihkan" />
      </div>
    </main>
  );
}
