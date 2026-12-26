"use client";
// Undangan Tim KlinikMu body (HYG-003, DEC-036; HYG-AUDIT-69): who invites, for which roles and until when, then the password. The token
// comes from the link's fragment and is posted to the console's sessionless staff-invite-lookup (no Server Action on this host).
import { useState } from "react";
import { EntryHead, EntrySteps } from "../../(auth)/entry-frame";
import { GoneNotice } from "../../(auth)/gone-notice";
import { LinkFacts } from "../../(auth)/link-facts";
import { untilWib } from "../../(auth)/until";
import { useLink } from "../_lib/use-link";
import { GONE, MemberAcceptForm } from "./accept-form";
import s from "../../(auth)/auth.module.css";

const TITLE = "Undangan Tim KlinikMu";

export function VendorInvitation({ labels }: { labels: Record<string, string> }) {
  const view = useLink("/vendor/undangan", "staff-invite-lookup");
  const [gone, setGone] = useState<string>(); // the link that was used or withdrawn while its form stood here
  if (view.kind === "wait") {
    return (
      <div aria-busy="true">
        <EntryHead title={TITLE} lead="Memeriksa undangan…" />
      </div>
    );
  }
  if (view.kind === "gone" || (view.kind === "open" && view.token === gone)) {
    return (
      <>
        <EntryHead title={TITLE} />
        <GoneNotice {...GONE} base="/vendor/masuk" />
      </>
    );
  }
  if (view.kind === "failed") {
    return (
      <>
        <EntryHead title={TITLE} />
        <p className={s.error} role="alert">
          Undangan belum dapat dibuka. Periksa koneksi, lalu muat ulang halaman ini.
        </p>
      </>
    );
  }
  const { name, email, roles, invitedBy, expiresAt } = view.data as { name: string; email: string; roles: string[]; invitedBy: string; expiresAt: string };
  return (
    <>
      <EntryHead
        title={TITLE}
        lead={
          <>
            <strong>{name}</strong>, Anda diundang bekerja di konsol pengelola.
          </>
        }
      />
      <EntrySteps steps={["Kata sandi", "Autentikator", "Kode cadangan"]} at={0} />
      <LinkFacts
        label="Isi undangan"
        facts={[
          ["Peran", roles.map((r) => labels[r] ?? r).join(", ")],
          ["Diundang oleh", invitedBy],
          ["Berlaku sampai", expiresAt && untilWib(new Date(expiresAt))],
        ]}
      />
      <p className={s.lead}>Buat kata sandi dulu. Setelah itu Anda memasang aplikasi autentikator, jadi siapkan ponsel Anda.</p>
      <MemberAcceptForm token={view.token} email={email} onGone={() => setGone(view.token)} />
    </>
  );
}
