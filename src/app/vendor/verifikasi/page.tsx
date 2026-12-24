import type { Metadata } from "next";
import { needsChallenge } from "../../(auth)/step-guard";
import { VerifyForm } from "../../(auth)/verifikasi/verify-form";
import s from "../../(auth)/auth.module.css";

export const metadata: Metadata = { title: "Verifikasi" };

export default async function VendorVerifikasiPage() {
  await needsChallenge("/vendor/masuk");
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <VerifyForm surface="vendor" base="/vendor/api/auth" home="/vendor/tenant" signIn="/vendor/masuk" />
      </div>
    </main>
  );
}
