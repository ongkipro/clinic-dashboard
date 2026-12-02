import type { Metadata } from "next";
import { AuthHeader } from "../../(auth)/auth-header";
import { VerifyForm } from "../../(auth)/verifikasi/verify-form";
import s from "../../(auth)/auth.module.css";

export const metadata: Metadata = { title: "Verifikasi" };

export default function VendorVerifikasiPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader surface="vendor" title="Verifikasi" lead="Masukkan kode dari aplikasi autentikator untuk melanjutkan." />
        <VerifyForm base="/vendor/api/auth" home="/vendor/tenant" signIn="/vendor/masuk" />
      </div>
    </main>
  );
}
