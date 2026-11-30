"use client";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { callAuth } from "../client";
import s from "../auth.module.css";

// Destinations and API base are props so the vendor console (SEC-21) reuses the form.
export function SignInForm({ base, home = "/", verify = "/verifikasi" }: { base?: string; home?: string; verify?: string }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    const r = await callAuth(
      "/sign-in/email",
      {
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      },
      base,
    );
    setBusy(false);
    if (!r.ok) return setError(r.message);
    window.location.replace(r.data.twoFactorRedirect ? verify : home);
  }

  return (
    <form className={s.group} onSubmit={onSubmit} noValidate={false}>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor="email">
          Email
        </label>
        <input
          className={s.input}
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          placeholder="Masukkan email"
          required
        />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="password">
          Kata sandi
        </label>
        <div className={s.inputWrap}>
          <input
            className={`${s.input} ${s.inputWithAction}`}
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            placeholder="Masukkan kata sandi"
            minLength={15}
            required
          />
          <button
            type="button"
            className={s.eyeBtn}
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Sembunyikan karakter" : "Tampilkan karakter"}
            aria-pressed={showPassword}
          >
            {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </button>
        </div>
      </div>
      <button className={s.primary} type="submit" aria-disabled={busy}>
        {busy ? "Memeriksa…" : "Masuk"}
      </button>
    </form>
  );
}
