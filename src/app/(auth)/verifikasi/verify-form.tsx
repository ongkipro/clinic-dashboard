"use client";
import { useState } from "react";
import { FormInput } from "../../../components/ui/form-input";
import { AuthHeader } from "../auth-header";
import { callAuth } from "../client";
import s from "../auth.module.css";

// `signIn`: the sign-in screen of this surface. A pending second factor has no session yet,
// so "Masuk dengan akun lain" is a plain link there (a new sign-in replaces the pending one).
// The header stands here because its lead follows the kind of code that is asked for.
export function VerifyForm({ surface, base, home = "/", signIn = "/masuk" }: { surface?: "app" | "vendor"; base?: string; home?: string; signIn?: string }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const code = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\s/g, "");
    setBusy(true);
    setError(undefined);
    const r = await callAuth(backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp", { code }, base);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    // The session just changed: a full load, so no page cached by the client router under
    // the previous session (e.g. a redirect to enrolment) is reused.
    window.location.replace(home);
  }

  return (
    <>
      <AuthHeader
        surface={surface}
        title="Verifikasi"
        lead={backup ? "Masukkan salah satu kode cadangan yang Anda simpan." : "Masukkan kode dari aplikasi autentikator untuk melanjutkan."}
      />
      <form method="post" className={s.group} onSubmit={onSubmit}>
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div className={s.field}>
          <label className={s.label} htmlFor="code">
            {backup ? "Kode cadangan" : "Kode 6 digit"}
          </label>
          {backup ? (
            <input
              key="backup"
              className={s.input}
              id="code"
              name="code"
              inputMode="text"
              autoComplete="one-time-code"
              placeholder="Masukkan kode cadangan"
              required
            />
          ) : (
            <FormInput
              key="totp"
              unstyled
              lock="digits"
              maxLength={6}
              className={`${s.input} ${s.code}`}
              id="code"
              name="code"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              placeholder="6 digit"
              required
            />
          )}
          <p className={s.help}>
            {backup ? "Setiap kode cadangan hanya bisa dipakai sekali." : "Buka aplikasi autentikator di ponsel Anda."}
          </p>
        </div>
        <button className={s.primary} type="submit" aria-disabled={busy}>
          {busy ? "Memeriksa…" : "Verifikasi"}
        </button>
        <button
          className={s.secondary}
          type="button"
          onClick={() => {
            setBackup(!backup);
            setError(undefined);
          }}
        >
          {backup ? "Pakai kode autentikator" : "Pakai kode cadangan"}
        </button>
        {/* A full load (plain <a>), like every other session change on these screens. */}
        <a className={s.secondary} href={signIn}>
          Masuk dengan akun lain
        </a>
      </form>
    </>
  );
}
