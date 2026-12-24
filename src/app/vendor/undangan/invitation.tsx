"use client";
// Undangan Tim KlinikMu body (HYG-003, DEC-036; HYG-AUDIT-69): reads the token from the link's fragment (useLinkToken) and posts it to
// the console's sessionless staff-invite-lookup (the vendor host takes no Server Action, src/proxy.ts). Shows the invited name and
// roles; an invalid, used or expired token shows one message and the way to sign in.
import Link from "next/link";
import { useEffect, useState } from "react";
import { forgetLinkToken, useLinkToken } from "../../../auth/link-token-client";
import { MemberAcceptForm } from "./accept-form";
import s from "../_lib/console.module.css";

const BASE = "/vendor/undangan";
type View = { name: string; email: string; roles: string[] } | null;

export function VendorInvitation({ labels }: { labels: Record<string, string> }) {
  const token = useLinkToken(BASE);
  // Keyed by the token it answers, so a second link pasted into the tab never shows the first one's answer.
  const [answer, setAnswer] = useState<{ token: string; info: View; failed?: true }>();
  useEffect(() => {
    if (!token) return;
    let live = true;
    void fetch("/vendor/api/console/staff-invite-lookup", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; name?: string; email?: string; roles?: string[] };
        if (res.ok && data.ok && data.name && data.email && data.roles) return { info: { name: data.name, email: data.email, roles: data.roles } };
        if (res.status === 404) forgetLinkToken(BASE);
        return res.status === 404 ? { info: null } : { info: null, failed: true as const };
      })
      .catch(() => ({ info: null, failed: true as const }))
      .then((v) => {
        if (live) setAnswer({ token, ...v });
      });
    return () => {
      live = false;
    };
  }, [token]);

  const view = answer && answer.token === token ? answer : token === null ? { info: null } : undefined;
  if (!view) return <p className={s.lead} aria-busy="true" />;
  if (view.info && token) {
    return (
      <>
        <p className={s.lead}>
          <strong>{view.info.name}</strong>, Anda diundang sebagai {view.info.roles.map((r) => labels[r] ?? r).join(", ")}. Buat kata sandi untuk akun Anda. Setelah
          masuk, Anda akan memasang aplikasi autentikator.
        </p>
        <MemberAcceptForm token={token} email={view.info.email} />
      </>
    );
  }
  return (
    <div className={s.box} role="status">
      <p className={s.boxText}>
        {"failed" in view && view.failed ? "Undangan belum dapat dibuka. Periksa koneksi lalu muat ulang halaman ini." : "Undangan sudah tidak berlaku. Minta undangan baru ke Pemilik Platform."}
      </p>
      <Link prefetch={false} className={s.plain} href="/vendor/masuk">
        Ke halaman Masuk
      </Link>
    </div>
  );
}
