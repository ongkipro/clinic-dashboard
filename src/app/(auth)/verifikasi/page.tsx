import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthHeader } from "../auth-header";
import { VerifyForm } from "./verify-form";
import s from "../auth.module.css";

export const metadata: Metadata = { title: "Verifikasi" };

// G-30: carries /masuk's ?undangan=<token> return-to; only a well-formed token is honoured, so the target is always local.
async function Form({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = (await searchParams).undangan;
  if (typeof t !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(t)) return <VerifyForm home="/masuk/dipulihkan" />;
  return <VerifyForm home={`/undangan/${t}`} signIn={`/masuk?undangan=${t}`} />;
}

export default function VerifikasiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader title="Verifikasi" lead="Masukkan kode dari aplikasi autentikator untuk melanjutkan." />
        <Suspense fallback={<VerifyForm home="/masuk/dipulihkan" />}>
          <Form searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
