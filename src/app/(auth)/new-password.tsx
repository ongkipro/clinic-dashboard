"use client";
// A new password behind a one-time link (invitation, recovery; both hosts): the address it is for, the password twice with the eye button,
// and one line that counts while typing. The caller posts the form; `newPasswordError` says first what would be refused anyway, so a
// mistake costs no request and keeps what was typed.
import { useState } from "react";
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem } from "../../auth/policy";
import { PasswordInput } from "./password-input";
import s from "./auth.module.css";

export function newPasswordError(form: FormData, email: string): string | undefined {
  const password = String(form.get("password") ?? "");
  return passwordProblem(password, email) ?? (password === String(form.get("confirm") ?? "") ? undefined : "Kedua kata sandi tidak sama.");
}

export function NewPassword({ email }: { email: string }) {
  const [length, setLength] = useState(0);
  const short = PASSWORD_MIN - length;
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
        <PasswordInput id="password" name="password" autoComplete="new-password" placeholder="Masukkan kata sandi baru" maxLength={PASSWORD_MAX} required aria-describedby="password-ket" onChange={(e) => setLength(e.target.value.length)} />
        <p id="password-ket" className={s.help} aria-live="polite">
          {length === 0 ? `Minimal ${PASSWORD_MIN} karakter. Boleh berupa beberapa kata.` : short > 0 ? `Masih kurang ${short} karakter` : "Panjangnya cukup"}
        </p>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="confirm">
          Ulangi kata sandi
        </label>
        <PasswordInput id="confirm" name="confirm" autoComplete="new-password" placeholder="Ulangi kata sandi baru" maxLength={PASSWORD_MAX} required />
      </div>
    </>
  );
}
