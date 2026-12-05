"use client";
// Pulihkan Akses link page body (IAM-15; HYG-AUDIT-69): reads the token from the link's fragment (useLinkToken), asks the server for
// the person and the clinic (viewRecoveryAction) and shows the form; anything unusable shows one neutral message.
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { forgetLinkToken, useLinkToken } from "../../../../auth/link-token-client";
import { type RecoveryView, viewRecoveryAction } from "./actions";
import { GONE } from "./copy";
import { RecoverForm } from "./recover-form";
import s from "../../auth.module.css";

const BASE = "/masuk/pulihkan";

export function Recovery() {
  const token = useLinkToken(BASE);
  // Keyed by the token it answers, so a second link pasted into the tab never shows the first one's answer.
  const [answer, setAnswer] = useState<{ token: string; info: RecoveryView }>();
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (!token) return;
    startTransition(async () => {
      const info = await viewRecoveryAction(token);
      if (!info) forgetLinkToken(BASE);
      setAnswer({ token, info });
    });
  }, [token]);

  const info = answer && answer.token === token ? answer.info : undefined;
  if (token === undefined || (token && info === undefined)) return <p className={s.lead} aria-busy="true" />;
  if (!token || !info) {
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
        <strong>{info.displayName}</strong>, buat kata sandi baru untuk akun Anda di {info.clinic}. Setelah disimpan, aplikasi
        autentikator lama dan kode cadangan dihapus dan semua sesi Anda berakhir. Saat masuk lagi, pasang aplikasi autentikator yang baru.
      </p>
      <RecoverForm token={token} email={info.email} />
    </>
  );
}
