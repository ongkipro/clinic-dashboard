// Pulihkan Akses link (IAM-15): opened by the staff member the Owner issued it for, before sign-in. Shows the person and the clinic for
// an open, unexpired link only; anything else shows one neutral message. The token is in the path, so the page sends no referrer.
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { lookupRecovery } from "../../../../../auth/recovery";
import { appPool } from "../../../../../modules/org/context/store";
import { AuthHeader } from "../../../auth-header";
import { GONE } from "./copy";
import { RecoverForm } from "./recover-form";
import s from "../../../auth.module.css";

export const metadata: Metadata = { title: "Pulihkan Akses", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function Recovery({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const info = await lookupRecovery(await appPool(), token);
  if (!info) {
    return (
      <div className={s.group} role="status">
        <p className={s.lead}>{GONE}</p>
        <Link prefetch={false} className={s.secondary} href="/masuk">
          Ke halaman Masuk
        </Link>
      </div>
    );
  }
  return (
    <>
      <p className={s.lead}>
        <strong>{info.displayName}</strong>, buat kata sandi baru untuk akun Anda di {info.clinic}. Setelah disimpan, aplikasi autentikator
        lama dan kode cadangan dihapus dan semua sesi Anda berakhir. Saat masuk lagi, pasang aplikasi autentikator yang baru.
      </p>
      <RecoverForm token={token} email={info.email} />
    </>
  );
}

export default function PulihkanPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader title="Pulihkan Akses" />
        <Suspense fallback={<p className={s.lead} aria-busy="true" />}>
          <Recovery params={params} />
        </Suspense>
      </div>
    </main>
  );
}
