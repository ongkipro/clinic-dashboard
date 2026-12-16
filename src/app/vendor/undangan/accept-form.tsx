"use client";
import { useState } from "react";
import { forgetLinkToken, keepLinkToken } from "../../../auth/link-token-client";
import s from "../_lib/console.module.css";

const COPY: Record<string, string> = {
  ACCOUNT_EXISTS: "Email ini sudah punya akun. Minta Pemilik Platform mengundang email lain.",
  ERR_NOT_FOUND: "Undangan sudah tidak berlaku. Minta undangan baru ke Pemilik Platform.",
};

export function MemberAcceptForm({ token, email }: { token: string; email: string }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const f = new FormData(event.currentTarget);
    const password = String(f.get("password") ?? "");
    if (password !== String(f.get("confirm") ?? "")) return setError("Kedua kata sandi tidak sama.");
    setBusy(true);
    setError(undefined);
    // HYG-AUDIT-69: dropped from the tab while the answer is pending; kept again only when the link is still usable.
    forgetLinkToken("/vendor/undangan");
    const res = await fetch("/vendor/api/console/staff-invite-accept", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password }),
    }).catch(() => null);
    setBusy(false);
    const data = res ? ((await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string }) : {};
    if (res?.ok && data.ok) return window.location.replace("/vendor/masuk?undangan=diterima");
    if (data.code !== "ERR_NOT_FOUND") keepLinkToken("/vendor/undangan", token);
    if (!res) return setError("Koneksi terputus. Coba Lagi.");
    setError(data.code === "PASSWORD_POLICY" && data.message ? data.message : (COPY[String(data.code)] ?? "Permintaan tidak dapat diproses. Coba Lagi."));
  }

  return (
    <form method="post" className={s.form} onSubmit={submit}>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor="email">
          Email
        </label>
        <input className={s.input} id="email" type="email" value={email} readOnly autoComplete="username" />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="password">
          Kata sandi baru
        </label>
        <input className={s.input} id="password" name="password" type="password" autoComplete="new-password" placeholder="Masukkan kata sandi baru" minLength={15} maxLength={128} required />
        <p className={s.help}>Minimal 15 karakter. Boleh berupa beberapa kata.</p>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="confirm">
          Ulangi kata sandi
        </label>
        <input className={s.input} id="confirm" name="confirm" type="password" autoComplete="new-password" placeholder="Ulangi kata sandi baru" minLength={15} maxLength={128} required />
      </div>
      <button className={s.primary} type="submit" aria-disabled={busy}>
        {busy ? "Menyimpan…" : "Terima Undangan"}
      </button>
    </form>
  );
}
