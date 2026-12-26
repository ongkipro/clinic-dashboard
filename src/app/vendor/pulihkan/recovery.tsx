"use client";
// No sign-in by itself here: after a recovery the person signs in, so the new password is used once knowingly before the new authenticator.
import { useState } from "react";
import { GONE_ASK, GONE_SENT_ASK, GONE_WHAT } from "../../(auth)/masuk/pulihkan/copy";
import { GoneNotice } from "../../(auth)/gone-notice";
import { RecoverText } from "../../(auth)/recover-text";
import { LinkPasswordForm } from "../_lib/link-form";
import { useLink } from "../_lib/use-link";
import s from "../../(auth)/auth.module.css";

export function VendorRecovery() {
  const view = useLink("/vendor/pulihkan", "recovery-lookup");
  const [sent, setSent] = useState<string>(); // the link that was gone when its form was sent
  if (view.kind === "wait") return <p className={s.lead} aria-busy="true">Memeriksa tautan…</p>;
  if (view.kind === "gone") return <GoneNotice what={GONE_WHAT} ask={GONE_ASK} base="/vendor/masuk" />;
  if (view.kind === "failed") {
    return (
      <p className={s.error} role="alert">
        Tautan belum dapat dibuka. Periksa koneksi, lalu muat ulang halaman ini.
      </p>
    );
  }
  if (view.token === sent) return <GoneNotice what={GONE_WHAT} ask={GONE_SENT_ASK} base="/vendor/masuk" />;
  const { name, email } = view.data as { name: string; email: string };
  return (
    <>
      <RecoverText name={name} place="konsol pengelola" />
      <LinkPasswordForm
        base="/vendor/pulihkan"
        action="recovery-use"
        token={view.token}
        email={email}
        label="Simpan Kata Sandi"
        words={{}}
        gone={() => setSent(view.token)}
        done={() => window.location.replace("/vendor/masuk?pulihkan=selesai")}
      />
    </>
  );
}
