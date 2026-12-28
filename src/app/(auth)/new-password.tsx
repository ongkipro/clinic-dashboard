"use client";
// A new password behind a one-time link (invitation, recovery; both hosts): the address it is for, the password twice with the eye button,
// and one line that counts while typing. The caller posts the form; `newPasswordError` says first what would be refused anyway, so a
// mistake costs no request and keeps what was typed.
import { useState } from "react";
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem } from "../../auth/policy";
import { PasswordInput } from "./password-input";
import s from "./auth.module.css";

const NOT_SAME = "Kedua kata sandi tidak sama.";
export function newPasswordError(form: FormData, email: string): string | undefined {
  const password = String(form.get("password") ?? "");
  return passwordProblem(password, email) ?? (password === String(form.get("confirm") ?? "") ? undefined : NOT_SAME);
}

/** `error`: what the form says above. The field it is about is marked while that is still true of what stands in it. */
export function NewPassword({ email, error }: { email: string; error?: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const short = PASSWORD_MIN - password.length;
  const refused = Boolean(error) && passwordProblem(password, email) === error;
  return (
    <>
      <div className={s.field}>
        <label className={s.label} htmlFor="email">
          Email
        </label>
        <input className={`${s.input} bg-muted! text-muted-foreground!`} id="email" type="email" value={email} readOnly autoComplete="username" />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="password">
          Kata sandi baru
        </label>
        <PasswordInput id="password" name="password" autoComplete="new-password" placeholder="Masukkan kata sandi baru" maxLength={PASSWORD_MAX} required aria-invalid={refused || undefined} aria-describedby="password-ket" onChange={(e) => setPassword(e.target.value)} />
        <p id="password-ket" className={s.help} aria-live="polite">
          {password.length === 0 || (refused && short <= 0) ? `Minimal ${PASSWORD_MIN} karakter. Boleh berupa beberapa kata.` : short > 0 ? `Masih kurang ${short} karakter` : "Panjangnya cukup"}
        </p>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="confirm">
          Ulangi kata sandi
        </label>
        <PasswordInput id="confirm" name="confirm" autoComplete="new-password" placeholder="Ulangi kata sandi baru" maxLength={PASSWORD_MAX} required aria-invalid={(error === NOT_SAME && confirm !== password) || undefined} onChange={(e) => setConfirm(e.target.value)} />
      </div>
    </>
  );
}
