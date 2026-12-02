import type { Metadata } from "next";
import { AuthHeader } from "../auth-header";
import { VerifyForm } from "./verify-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Verifikasi" };

export default function VerifikasiPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader title="Verifikasi" lead="Masukkan kode dari aplikasi autentikator untuk melanjutkan." />
        <VerifyForm />
      </div>
    </main>
  );
}
